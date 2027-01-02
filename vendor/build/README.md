# Rebuilding `vendor/belay-vendor.js`

Only needed to update a JavaScript library or to add one. `belay-vendor.js` bundles them all, at the versions pinned in `package-lock.json`. With Node, from this folder:

    npm ci
    npx esbuild entry.js --bundle --format=esm --minify --target=es2022 --legal-comments=linked --outfile=../belay-vendor.js

If the list of libraries or their versions change, update in the same commit `../LICENSES.txt`, which gathers their licence files, the table of projects in the main `README.md`, and the list at the bottom of the home page (`credits` in `app/main.js`).
