// Modèle d'une nouvelle formation : EspaceProf, EspaceFormation et Exos.
const IMPORTS = `import sys

import numpy as np
import pandas as pd
import matplotlib
import matplotlib.pyplot as plt
import seaborn as sns
import sklearn`

const VERSIONS = `versions = {
    "Python": sys.version.split()[0],
    "NumPy": np.__version__,
    "Pandas": pd.__version__,
    "scikit-learn": sklearn.__version__,
    "Seaborn": sns.__version__,
    "Matplotlib": matplotlib.__version__,
}

print(f"{'Librairie':<14} Version")
print("─" * 24)
for nom, version in versions.items():
    print(f"{nom:<14} {version}")`

export const FOLDERS = {teacher: 'EspaceProf', course: 'EspaceFormation', exercises: 'Exos'}

export const notebookTemplate = {cells: [IMPORTS, VERSIONS].map(source => ({cell_type: 'code', source, metadata: {}, outputs: []}))}
