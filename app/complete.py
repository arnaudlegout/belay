# Ce que seul Python sait pour compléter le code : variables vivantes, colonnes, clés et fichiers.
# Le reste vient de l'analyse du texte (app/analyzer.js). Rien n'est exécuté ici, pas même une propriété.
import inspect, json, os, re, types

_CHAIN = re.compile(r"""[^\W\d]\w*(?:\.[^\W\d]\w*|\[(?:"[^"\n]*"|'[^'\n]*'|\d+)\])*""")

def _is_frame(value):
    return type(value).__name__ == "DataFrame" and hasattr(type(value), "columns")

def _last_expression(text):
    """« x = df[df.a > 3].head() » donne « df[df.a > 3].head() »."""
    i, depth = len(text), 0
    while i:
        c = text[i - 1]
        if c in ")]":
            depth += 1
        elif c in "([":
            if not depth:
                break
            depth -= 1
        elif not depth and not (c.isalnum() or c in "_."):
            break
        i -= 1
    return text[i:]

def _look(expression):
    """Valeur d'un nom, d'un attribut ou d'un élément déjà calculés ; None sinon."""
    live = _shell.user_ns
    if not _CHAIN.fullmatch(expression):
        return None
    first, *steps = re.findall(r"""^\w+|\.\w+|\[[^\]]*\]""", expression)
    value = live.get(first)
    for step in steps:
        if step[0] == ".":
            name = step[1:]
            if isinstance(value, types.ModuleType):
                value = vars(value).get(name)
            elif _is_frame(value) and not hasattr(type(value), name):
                value = value[name] if name in value.columns else None
            else:
                value = getattr(value, "__dict__", {}).get(name)
        else:
            key = step[1:-1]
            key = int(key) if key.isdigit() else key[1:-1]
            if type(value) not in (dict, list, tuple) and not _is_frame(value):
                return None
            try:
                value = value[key]
            except Exception:
                return None
    return value

def _keys(before):
    """Colonnes ou clés désignées par la chaîne en cours : df["…, df[["a", "…, df.loc[:, "…, sns.boxplot(df, x="…"""
    inside = re.search(r"""\[\s*(?:\[\s*)?(?:(?:"[^"]*"|'[^']*'|:)\s*,\s*)*$""", before)
    if inside:
        expression = _last_expression(before[:inside.start()].rstrip()).removesuffix(".loc")
        value = _look(expression)
        if type(value) is dict:
            return list(value)
        root = re.match(r"\w+", expression)  # df[df.a > 3].head()["… : les colonnes de df
        value = value if value is not None else _look(root[0]) if root else None
        return list(value.columns) if _is_frame(value) else None
    called = re.search(r"([\w.]+)\(([^()]*)$", before)
    if called and not re.search(r"(^|\.)(to|read)_\w+$", called[1]):
        for name in [called[1].partition(".")[0], *re.findall(r"[^\W\d]\w*", called[2])]:
            if _is_frame(_look(name)):
                return list(_look(name).columns)

def _files(before, typed, explicit):
    if not explicit and not re.search(r"(open|read_\w+|to_\w+|load\w*|imread|savefig|Path|listdir)\(\s*$", before):
        return []
    folder, slash, _ = typed.rpartition("/")
    folder += slash
    try:
        return [folder + n + "/" * os.path.isdir(folder + n) for n in sorted(os.listdir(folder or "."), key=str.lower) if not n.startswith(".")]
    except OSError:
        return []

def _kind(value):
    return ("namespace" if isinstance(value, types.ModuleType) else "class" if isinstance(value, type)
        else "method" if isinstance(value, types.MethodType) else "function" if callable(value) and hasattr(value, "__name__") else "variable")

def _question(text):
    """Rend une liste de [nom, nature]."""
    q = json.loads(text)
    found = []
    if q["string"]:
        keys = _keys(q["head"])
        found = [[k, "property"] for k in keys if isinstance(k, str) and not set(k) & set("\"'\\\n")] if keys is not None else [[f, "text"] for f in _files(q["head"], q["typed"], q["explicit"])]
    elif q["head"].endswith("."):
        value = _look(_last_expression(q["head"][:-1]))
        if value is not None:
            for name in dir(value):
                static = inspect.getattr_static(value, name, None)
                found.append([name, "property" if static is None or isinstance(static, property) else "method" if callable(static) else "property"])
    else:
        found = [[n, _kind(v)] for n, v in _shell.user_ns.items() if not n.startswith("_") and n not in ("In", "Out", "exit", "quit", "get_ipython", "open")]
    return json.dumps(found[:3000])
