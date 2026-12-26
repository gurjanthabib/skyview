#!/bin/bash
# Builds Skyview and publishes it to GitHub Pages (the gh-pages branch)
set -e; cd "$(dirname "$0")"; npx vite build
URL=$(git remote get-url origin); N=$(git config user.name); M=$(git config user.email); T=$(mktemp -d)
cp -R dist/. "$T"; touch "$T/.nojekyll"; cd "$T"; git init -q -b gh-pages; git config user.name "$N"; git config user.email "$M"
git add -A; git commit -qm "Publish site"; git push -qf "$URL" gh-pages; echo "Published. GitHub updates the page within a minute or two."
