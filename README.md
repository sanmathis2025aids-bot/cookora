# Cookora

Cookora's frontend is published to GitHub Pages by the workflow in
`.github/workflows/pages.yml`. The Flask/Gemini API can be deployed separately
to Render from `render.yaml`.

To deploy the backend, create a Render Blueprint from this repository and set
`GEMINI_API_KEY` as a secret environment variable for the `cookora-api` service.
Never commit `.env` files or API keys. The frontend is configured to call
`https://cookora-api.onrender.com`; if Render assigns a different service URL,
update `API_BASE_URL` in `script.js` and redeploy the Pages site.

GitHub Pages hosts only static files. Chat requires the separately deployed
Flask service to be running with a valid Gemini API key.
