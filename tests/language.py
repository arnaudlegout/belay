"""Reads the source code to check the three rules on languages, without a browser:
comments in English only, every text of the interface in French and in English, and only English in the terminal."""
import io, pathlib, re, tokenize

ROOT = pathlib.Path(__file__).parent.parent
# Words that only French has; short ones that English shares (on, son, me, main, note…) are left out.
FRENCH = re.compile(r"[àâçéèêëîïôùûœÀÂÇÉÈÊÎÔÙÛŒ«»]|\b(le|la|les|un|une|des|du|et|ou|est|sont|sur|dans|pour|avec|sans|votre|vos|vous|qui|que|chez|pas|aucun|ce|cette|ces|tout|tous|ajouter|ouvrir|fermer|fichiers?|notebook du|apprenants?|formateur|formation|créer|supprimer|renommer|nouveau|voir|copie|erreur|racine|répertoires?|distribuer|montrer)\b", re.I)
WORDS = ("return", "typeof", "case", "in", "of", "else", "do", "await", "yield", "new", "void", "delete")


def scan(s, i=0, out=None, inside=False):
    """Comments and strings of a JavaScript source: [(kind, start, end)]; a template comes whole, then the strings in its ${…}."""
    out, prev, depth = [] if out is None else out, "", 0
    while i < len(s):
        c = s[i]
        if c.isspace(): i += 1; continue
        if s.startswith("//", i) or s.startswith("/*", i):
            end = s.find("\n", i) if s[i + 1] == "/" else s.index("*/", i) + 2
            end = len(s) if end < 0 else end
            out.append(("comment", i, end)); i = end; continue
        if c in "'\"":
            j = i + 1
            while s[j] != c: j += 2 if s[j] == "\\" else 1
            out.append(("string", i, j + 1)); i, prev = j + 1, "x"; continue
        if c == "`":
            k, j = len(out), i + 1; out.append(None)
            while s[j] != "`":
                if s[j] == "\\": j += 2
                elif s.startswith("${", j): j = scan(s, j + 2, out, True) + 1
                else: j += 1
            out[k] = ("template", i, j + 1); i, prev = j + 1, "x"; continue
        if c == "/" and prev in ("", "keyword", *"(,=:[!&|?{};+-*%<>~^"):
            j, group = i + 1, False
            while s[j] != "/" or group:
                if s[j] == "\\": j += 1
                elif s[j] in "[]": group = s[j] == "["
                j += 1
            i, prev = j + 1, "x"; continue
        if inside and c in "{}":
            if c == "}" and not depth: return i
            depth += 1 if c == "{" else -1
        m = re.compile(r"[\w$]+").match(s, i)
        if m: prev, i = "keyword" if m[0] in WORDS else "x", m.end(); continue
        prev, i = "x" if c in ")]" else c, i + 1
    return out


def translations(s, tokens):
    """Arguments of each call to t(): [(start, end, [(start, end)])]."""
    ends, calls = {a: b for _, a, b in tokens}, []
    for m in re.finditer(r"(?<![\w.$])t\(", s):
        if any(k != "template" and a <= m.start() < b for k, a, b in tokens): continue
        i, depth, cuts = m.end(), 0, [m.end()]
        while depth or s[i] != ")":
            if i in ends: i = ends[i]; continue
            if s[i] in "([{": depth += 1
            elif s[i] in ")]}": depth -= 1
            elif s[i] == "," and not depth: cuts.append(i + 1)
            i += 1
        calls.append((m.start(), i + 1, list(zip(cuts, [c - 1 for c in cuts[1:]] + [i]))))
    return calls


def values(text):
    """Names used in the code of a text, without its words: both languages must show the same ones."""
    code, i, inside = "", 0, []
    while i < len(text):
        c = text[i]
        if inside and inside[-1] == "`":
            if c == "\\": i += 1
            elif c == "`": inside.pop()
            elif text.startswith("${", i): inside.append("{"); i += 1
            code += " "
        elif c == "'": i = text.index("'", i + 1); code += " "
        elif c == "`": inside.append(c)
        elif c == "}" and inside: inside.pop(); code += " "
        else: code += c
        i += 1
    return set(re.findall(r"(?<![\w.])[a-zA-Z_]\w*(?:\.\w+)*", code)) - {"countFr", "countEn", "String"}


def at(path, s, i): return f"{path.relative_to(ROOT).as_posix()}:{s.count(chr(10), 0, i) + 1}"


def comments():
    """French comments, in every source file."""
    found = []
    def note(path, s, i, text):
        if FRENCH.search(re.sub(r"[\"'“«`][^\"'”»`]*[\"'”»`]|[\w/.-]+\.\w+", "", text)): found.append(f"{at(path, s, i)} {text.strip()[:90]}")
    for path in [*ROOT.glob("app/*.js"), ROOT / "sw.js", ROOT / "vendor/build/entry.js"]:
        s = path.read_text("utf-8")
        for kind, a, b in scan(s):
            if kind == "comment": note(path, s, a, s[a:b])
    for path in [*ROOT.glob("app/*.css"), ROOT / "index.html"]:
        s = path.read_text("utf-8")
        for m in re.finditer(r"/\*.*?\*/|<!--.*?-->", s, re.S): note(path, s, m.start(), m[0])
    for path in [*ROOT.glob("app/*.py"), *ROOT.glob("tests/*.py"), ROOT / "serve.py"]:
        s = path.read_text("utf-8")
        starts, fresh = [0], True
        for line in s.splitlines(True): starts.append(starts[-1] + len(line))
        for tok in tokenize.generate_tokens(io.StringIO(s).readline):
            if tok.type == tokenize.COMMENT or tok.type == tokenize.STRING and fresh: note(path, s, starts[tok.start[0] - 1] + tok.start[1], tok.string)
            if tok.type != tokenize.COMMENT: fresh = tok.type in (tokenize.NEWLINE, tokenize.NL, tokenize.INDENT, tokenize.DEDENT)
    return found


# Names and contents that stay as they are in both languages.
SAME = {"app/learner.js": ["'Formation'"], "app/template.js": None, "app/view.js": "PHRASES"}


def texts():
    """Texts of the interface written in one language only, or whose two versions do not show the same values."""
    found = []
    for path in ROOT.glob("app/*.js"):
        s, name = path.read_text("utf-8"), path.relative_to(ROOT).as_posix()
        tokens = scan(s); calls = translations(s, tokens)
        if name != "app/lang.js":
            for a, b, parts in calls:
                if len(parts) != 2: found.append(f"{at(path, s, a)} needs both languages: {s[a:b][:90]}"); continue
                fr, en = [s[x:y].strip() for x, y in parts]
                if (fr, en) == ("fr", "en"): continue
                if fr == "'Switch to English'": continue  # the flag is named in the other language
                if FRENCH.search(re.sub(r"\$\{[^}]*\}", "", re.sub(r"[“][^”]*[”]", "", en))): found.append(f"{at(path, s, a)} French in the English text: {en[:90]}")
                if values(fr) != values(en): found.append(f"{at(path, s, a)} not the same values: {sorted(values(fr) ^ values(en))}")
            # Assigned directly, a text would stay in its language when the flag is clicked: put() is needed.
            for m in re.finditer(r"\.(textContent|title|ariaLabel|placeholder) = .*(?<![\w.])(t|both)\(|\b(button|el|tab)\.(title|ariaLabel) = .*", s): found.append(f"{at(path, s, m.start())} use put(): {m[0][:90]}")
        for kind, a, b in tokens:
            text = s[a:b]
            if kind == "comment" or any(x <= a and b <= y for x, y, _ in calls): continue
            allowed = SAME.get(name, [])
            if allowed is None or text in allowed: continue
            if isinstance(allowed, str) and s.index(f"const {allowed} = ") < a < s.index("\n}\n", s.index(f"const {allowed} = ")): continue
            plain = text if kind == "string" else re.sub(r"\$\{.*?\}", "", text, flags=re.S).replace("sans-serif", "")
            if " " not in plain and re.fullmatch(r"['`][\w./:#@\[\]=\"^$-]*['`]", plain) and not re.fullmatch(r"'[A-ZÀ-Ý][a-zà-ÿ]+'", plain) and not re.search(r"[à-ÿ]", plain): continue # identifiers
            if FRENCH.search(plain): found.append(f"{at(path, s, a)} only in one language: {text[:90]}")
    return found


if __name__ == "__main__":
    problems = comments() + texts()
    print(*problems, sep="\n"); raise SystemExit(bool(problems))
