# The same code runs in a notebook of Belay and in an ordinary Python: see speed.py.
import json, os, sys, time, warnings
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

a, m = rng.random(3_000_000), rng.random((900, 900))
n = 1_000_000
df = pd.DataFrame({'key': rng.integers(0, 1000, n), 'group': rng.choice(['a', 'b', 'c', 'd'], n), 'value': rng.random(n)})
other = pd.DataFrame({'key': np.arange(1000), 'weight': rng.random(1000)})
df.head(200_000).to_csv('bench.csv', index=False)
X, y = make_classification(20_000, 20, n_informative=10, random_state=0)

TESTS = {
    'Python': {'loop': loop, 'recursion': lambda: fib(27), 'dictionary': words, 'objects': objects},
    'NumPy': {'elementwise': lambda: np.sqrt(a * a + 1).sum(), 'exp and sin': lambda: (np.exp(-a) * np.sin(a)).sum(), 'sort': lambda: np.sort(a), 'matrix product': lambda: m @ m},
    'pandas': {'groupby': lambda: df.groupby(['key', 'group'])['value'].mean(), 'merge': lambda: df.merge(other, on='key'), 'sort_values': lambda: df.sort_values('value'), 'read_csv': lambda: pd.read_csv('bench.csv')},
    'scikit-learn': {'random forest': lambda: RandomForestClassifier(50, n_jobs=jobs, random_state=0).fit(X, y), 'gradient boosting': lambda: HistGradientBoostingClassifier(max_iter=50, early_stopping=False, random_state=0).fit(X, y),
                     'logistic regression': lambda: LogisticRegression(max_iter=200).fit(X, y), 'SVM': lambda: SVC().fit(X[:5000], y[:5000]), 'PCA': lambda: PCA(5).fit(X)},
}
result = {}
for family, tests in TESTS.items():
    for name, test in tests.items():
        times = []
        while len(times) < 5 and sum(times) < 3:  # the best of up to five: what the machine does when nothing disturbs it
            start = time.perf_counter(); test(); times.append(time.perf_counter() - start)
        result[f'{family} | {name}'] = min(times)
os.remove('bench.csv')
print('BENCH' + json.dumps({'versions': {'python': sys.version.split()[0], 'numpy': np.__version__, 'pandas': pd.__version__, 'scikit-learn': sklearn.__version__}, 'times': result}))
