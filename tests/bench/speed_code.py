# The same code runs in a notebook of Belay and in an ordinary Python: see speed.py.
import json, math, os, re, sys, time, warnings
import numpy as np, pandas as pd, sklearn
from sklearn.svm import SVC
from sklearn.datasets import make_classification
from sklearn.decomposition import PCA
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
warnings.filterwarnings('ignore')
jobs = int(os.environ.get('BENCH_JOBS', 1))
rng = np.random.default_rng(0)

def loop():
    total = 0
    for i in range(3_000_000): total += i * i % 7
    return total
def fib(n): return n if n < 2 else fib(n - 1) + fib(n - 2)
def words():
    count = {}
    for w in ('the quick brown fox jumps over the lazy dog ' * 40_000).split(): count[w] = count.get(w, 0) + 1
    return sorted(count.items(), key=lambda p: -p[1])
class Point:
    def __init__(self, x): self.x = x
    def moved(self): return Point(self.x + 1)
def objects():
    p = Point(0)
    for _ in range(500_000): p = p.moved()
    return p.x

def bodies():
    x, y, vx, vy = 1.0, 0.0, 0.0, 1.0
    for _ in range(400_000):
        d = math.sqrt(x * x + y * y) ** 3; vx -= x / d * .001; vy -= y / d * .001; x += vx * .001; y += vy * .001
    return x
def texts():
    lines = [f'{k};{k * 1.5:.2f};name {k % 100}' for k in range(150_000)]
    return len('\n'.join(l.upper().replace('NAME', 'n') for l in lines if l.split(';')[2] != 'name 7'))
def errors():
    n = 0
    for k in range(200_000):
        try: [][k]
        except IndexError: n += 1
    return n
def lists(): return sum(sorted([(k * 7919) % 100_003 for k in range(300_000)], key=lambda v: -v)[::2])
document = {str(k): {'name': f'n{k}', 'values': list(range(10))} for k in range(20_000)}
prose = 'write to ann@example.com or bob@test.org, on 2027-01-02 ' * 10_000

a, m = rng.random(3_000_000), rng.random((900, 900))
n = 1_000_000
df = pd.DataFrame({'key': rng.integers(0, 1000, n), 'group': rng.choice(['a', 'b', 'c', 'd'], n), 'value': rng.random(n)})
other = pd.DataFrame({'key': np.arange(1000), 'weight': rng.random(1000)})
small, flat = rng.random(1000), rng.random(1000, dtype='float32')
names = df['group'] + '-' + df['key'].astype(str)
df.head(200_000).to_csv('bench.csv', index=False)
X, y = make_classification(20_000, 20, n_informative=10, random_state=0)

TESTS = {
    'Python': {'loop': loop, 'recursion': lambda: fib(27), 'dictionary': words, 'objects': objects, 'floats': bodies, 'strings': texts, 'exceptions': errors,
               'lists and sort': lists, 'json': lambda: json.loads(json.dumps(document)), 'regex': lambda: re.findall(r'\w+@\w+\.\w+|\d{4}-\d\d-\d\d', prose)},
    'NumPy': {'large arrays': lambda: np.sqrt(a * a + 1).sum(), 'small arrays': lambda: [np.sqrt(small * small + 1).sum() for _ in range(50_000)], 'small arrays, float32': lambda: [(flat * flat + 1).sum() for _ in range(50_000)], 'exp and sin': lambda: (np.exp(-a) * np.sin(a)).sum(), 'sort': lambda: np.sort(a), 'matrix product': lambda: m @ m, 'linear system': lambda: np.linalg.solve(m, m[0]), 'random numbers': lambda: rng.normal(size=3_000_000)},
    'pandas': {'groupby': lambda: df.groupby(['key', 'group'])['value'].mean(), 'merge': lambda: df.merge(other, on='key'), 'sort_values': lambda: df.sort_values('value'), 'read_csv': lambda: pd.read_csv('bench.csv'), 'filter': lambda: df[(df.value > .5) & (df.key < 500)], 'text columns': lambda: names.str.contains('7').sum(), 'apply': lambda: df.value.head(300_000).apply(lambda v: v * 2 + 1)},
    'scikit-learn': {'random forest': lambda: RandomForestClassifier(50, n_jobs=jobs, random_state=0).fit(X, y), 'gradient boosting': lambda: HistGradientBoostingClassifier(max_iter=50, early_stopping=False, random_state=0).fit(X, y),
                     'logistic regression': lambda: LogisticRegression(max_iter=200).fit(X, y), 'SVM': lambda: SVC().fit(X[:5000], y[:5000]), 'PCA': lambda: PCA(5).fit(X)},
}
result, cores = {}, {}
for family, tests in TESTS.items():
    for name, test in tests.items():
        times, used, begun = [], time.process_time(), time.perf_counter()
        while len(times) < 5 and sum(times) < 3:  # the best of up to five: what the machine does when nothing disturbs it
            start = time.perf_counter(); test(); times.append(time.perf_counter() - start)
        result[f'{family} | {name}'] = min(times); cores[f'{family} | {name}'] = (time.process_time() - used) / (time.perf_counter() - begun)  # cores really at work
os.remove('bench.csv')
print('BENCH' + json.dumps({'versions': {'python': sys.version.split()[0], 'numpy': np.__version__, 'pandas': pd.__version__, 'scikit-learn': sklearn.__version__}, 'times': result, 'cores': cores}))
