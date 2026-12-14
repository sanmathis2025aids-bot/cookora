# Cookora

This repository contains the static Cookora frontend for GitHub Pages. The
GitHub Actions workflow deploys the site whenever changes are pushed to `main`.

GitHub Pages does not run the Flask backend. The interface will load, but the
chat and backend health check need a separately hosted `/chat` and `/health`
service to work. No backend code or environment files are included in this
static-site repository.

After creating a public GitHub repository from this folder and pushing to
`main`, the Pages workflow publishes the site. Its URL is shown under the
repository's **Settings → Pages** and in the workflow run.
