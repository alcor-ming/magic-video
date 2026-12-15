import json
import re


class CompileError(ValueError):
    def __init__(self, source, line, path, message):
        self.source, self.line, self.path = source, line, path
        super().__init__(f"{source}:{line} {path}: {message}")


class Source:
    def __init__(self, text, name):
        self.name = name
        self.lines = {"$": 1}
        if isinstance(text, dict):
            # Already parsed Work input. Keep nested character and word records intact.
            self.data = text
            return
        records = []
        for line, raw in enumerate(text.splitlines(), 1):
            body = raw.lstrip(" ")
            if not body or body.startswith("#"):
                continue
            indent = len(raw) - len(body)
            if "\t" in raw or indent % 2 or indent > 64:
                raise CompileError(name, line, "$", "invalid indentation")
            if re.match(r"- +[a-zA-Z][\w-]*: ", body):
                if not body.startswith("- ") or body[2] == " ":
                    raise CompileError(name, line, "$", "expected '- '")
                records.append((indent, line, "-"))
                indent, body = indent + 2, body[2:]
            records.append((indent, line, body.rstrip()))
        self.records, self.index = records, 0
        self.data = self.block(0, "$") if records else {}
        if self.index != len(records) or not isinstance(self.data, dict):
            self.fail("$", "expected root mapping")

    def fail(self, path, message):
        parent = path
        while parent not in self.lines:
            parent = re.sub(r"(\.[^.\[]+|\[\d+\])$", "", parent)
        raise CompileError(self.name, self.lines[parent], path, message)

    def block(self, level, path):
        sequence = self.records[self.index][2].split(" ", 1)[0] == "-"
        result = [] if sequence else {}
        while self.index < len(self.records):
            indent, line, body = self.records[self.index]
            if indent < level:
                break
            if indent != level:
                raise CompileError(self.name, line, path, "unexpected indentation")
            self.index += 1
            if sequence:
                if body != "-" and not body.startswith("- "):
                    raise CompileError(self.name, line, path, "expected sequence item")
                child, rest = f"{path}[{len(result)}]", body[1:].strip()
            else:
                key, sep, rest = body.partition(":")
                if not sep or not re.fullmatch(r"[A-Za-z][\w-]*", key) or (rest and rest[0] != " "):
                    raise CompileError(self.name, line, path, "invalid mapping key")
                child = f"{path}.{key}"
                if key in result:
                    raise CompileError(self.name, line, child, "duplicate key")
                rest = rest.strip()
            self.lines[child] = line
            if not rest or rest.startswith("#"):
                if self.index == len(self.records) or self.records[self.index][0] != level + 2:
                    self.fail(child, "missing value")
                value = self.block(level + 2, child)
            else:
                flow = Flow(self, rest, line)
                value = flow.value(child, 0)
                if flow.text and not flow.text.startswith("#"):
                    self.fail(child, "unexpected trailing expression")
            if sequence:
                result.append(value)
            else:
                result[key] = value
        return result


class Flow:
    def __init__(self, source, text, line):
        self.source, self.text, self.line = source, text, line

    def take(self, token):
        if self.text.startswith(token):
            self.text = self.text[len(token):].lstrip()
            return True
        return False

    def value(self, path, depth):
        self.source.lines[path] = self.line
        if depth > 32:
            self.source.fail(path, "excessive nesting")
        mapping = self.take("{")
        if mapping or self.take("["):
            result, close = ({}, "}") if mapping else ([], "]")
            if self.take(close):
                return result
            while True:
                if mapping:
                    match = re.match(r"([A-Za-z][\w-]*): +", self.text)
                    if not match:
                        self.source.fail(path, "invalid flow key")
                    key = match[1]
                    self.take(match[0])
                    if key in result:
                        self.source.fail(f"{path}.{key}", "duplicate key")
                    result[key] = self.value(f"{path}.{key}", depth + 1)
                else:
                    result.append(self.value(f"{path}[{len(result)}]", depth + 1))
                if self.take(close):
                    return result
                if not self.take(","):
                    self.source.fail(path, f"expected comma or {close}")
        if self.text.startswith('"'):
            try:
                value, length = json.JSONDecoder().raw_decode(self.text)
                value.encode("utf-8")
            except ValueError:
                self.source.fail(path, "invalid quoted string")
            self.text = self.text[length:].lstrip()
            return value
        if self.text.startswith("'"):
            match = re.match(r"'((?:[^']|'')*)'", self.text)
            if not match:
                self.source.fail(path, "invalid quoted string")
            self.take(match[0])
            return match[1].replace("''", "'")
        token = re.match(r"[^,\]}\s]*", self.text)[0]
        self.take(token)
        if token in ("false", "true"):
            return token == "true"
        if re.fullmatch(r"-?(0|[1-9]\d*)(\.\d+)?", token, re.ASCII) and len(token) <= 64:
            return float(token) if "." in token else int(token)
        if re.fullmatch(r"[0-9]+/[0-9]+", token):
            return token
        if re.fullmatch(r"[A-Za-z][A-Za-z0-9_./-]*", token) and token.lower() not in ("null", "true", "false"):
            return token
        self.source.fail(path, "unsafe scalar, alias, date or unquoted expression")
