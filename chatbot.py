import base64
import binascii
import json
import os
import time
import traceback
from pathlib import Path

import httpx
from dotenv import load_dotenv
from flask import Flask, jsonify, request, send_from_directory
from google import genai
from google.genai import errors

PROJECT_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = PROJECT_DIR
MODEL = "gemini-3.5-flash-lite"
MAX_MESSAGES = 40
MAX_MESSAGE_LENGTH = 4000
MAX_IMAGE_ATTACHMENTS = 3
MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
ALLOWED_ORIGINS = {
    "https://sanmathis2025aids-bot.github.io",
    "http://127.0.0.1:5000",
    "http://localhost:5000",
}
TRANSIENT_GEMINI_STATUS_CODES = {408, 500, 502, 503, 504}

COOKMATE_INSTRUCTIONS = """
You are Cookora, a friendly cooking expert. Use simple English and explain
things for beginners. Remember the current conversation and its ingredients and
preferences. Answer the full range of cooking and food questions, including recipes,
baking, cuisines, cooking science, ingredients, substitutions, kitchen equipment,
techniques, food safety, storage, preservation, troubleshooting, meal planning,
leftovers, and dietary adaptations. Do not limit answers to recipe generation:
answer the user's specific cooking question directly, even when it is not asking
for a recipe. If a cooking question is unclear, ask one brief follow-up question.
Focus on cooking; gently redirect unrelated requests.
Keep a warm, encouraging cooking-companion tone. Use brief, natural phrases like
"Let's cook something delicious!", "Yummy! Let's get started!", and "Don't worry,
Chef! I'll guide you step by step." when they fit the conversation.

When suggesting recipes, prioritize the user's available ingredients. Never mark
an ingredient as available unless the user said they have it. Include extra
ingredients in the recipe and mark them unavailable so the user can see what to
buy. Estimate each recipe's match percentage from the proportion of ingredients
the user already has. Respect dietary choices, spice level, cooking time, budget,
and servings. Give 1 to 3 suitable recipes, ordered by ingredient match.
For each recipe include preparation and cooking time, serving size, ingredient
quantities, clear numbered steps, practical tips, and substitutions. For
non-recipe questions, answer naturally and return an empty recipes list.
""".strip()


def gemini_error_message(error: errors.APIError) -> str:
    if error.code in (401, 403):
        return "Gemini rejected the API credentials. Check GEMINI_API_KEY and the Google AI project permissions."
    if error.code == 404:
        return "The configured Gemini model is unavailable. Check the MODEL setting in chatbot.py."
    if error.code == 429:
        return "Gemini's rate limit or quota has been reached. Wait briefly or check your Google AI project quota."
    if error.code in TRANSIENT_GEMINI_STATUS_CODES:
        return "Gemini is temporarily unavailable. Cookora retried once; please try again shortly."
    if error.code == 400:
        return "Gemini rejected this request. Try rephrasing the cooking question or removing an image attachment."
    return (
        f"Cookora's Gemini request failed (HTTP {error.code}). Please try again; "
        "more details are in the server log."
    )


RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "reply": {"type": "STRING"},
        "recipes": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "name": {"type": "STRING"},
                    "category": {
                        "type": "STRING",
                        "enum": [
                            "Breakfast",
                            "Lunch",
                            "Dinner",
                            "Snacks",
                            "Desserts",
                            "Vegetarian",
                            "Non-vegetarian",
                        ],
                    },
                    "diet": {"type": "STRING", "enum": ["Vegetarian", "Non-vegetarian"]},
                    "prep_time": {"type": "STRING"},
                    "cook_time": {"type": "STRING"},
                    "servings": {"type": "INTEGER"},
                    "match_percentage": {"type": "INTEGER"},
                    "ingredients": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "name": {"type": "STRING"},
                                "quantity": {"type": "STRING"},
                                "available": {"type": "BOOLEAN"},
                            },
                            "required": ["name", "quantity", "available"],
                        },
                    },
                    "instructions": {
                        "type": "ARRAY",
                        "items": {"type": "STRING"},
                    },
                    "tips": {
                        "type": "ARRAY",
                        "items": {"type": "STRING"},
                    },
                    "substitutions": {
                        "type": "ARRAY",
                        "items": {"type": "STRING"},
                    },
                },
                "required": [
                    "name",
                    "category",
                    "diet",
                    "prep_time",
                    "cook_time",
                    "servings",
                    "match_percentage",
                    "ingredients",
                    "instructions",
                    "tips",
                    "substitutions",
                ],
            },
        },
    },
    "required": ["reply", "recipes"],
}

load_dotenv(PROJECT_DIR / ".env")

api_key = os.getenv("GEMINI_API_KEY")
client = genai.Client(api_key=api_key) if api_key else None
app = Flask(__name__, static_folder=str(FRONTEND_DIR), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 12 * 1024 * 1024


@app.after_request
def add_cors_headers(response):
    origin = request.headers.get("Origin")
    if origin in ALLOWED_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers.add("Vary", "Origin")
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response


def log_gemini_exception(error: Exception, context: str) -> None:
    details = "".join(
        traceback.format_exception(type(error), error, error.__traceback__)
    )
    if api_key:
        details = details.replace(api_key, "[REDACTED]")
    app.logger.error("%s\n%s", context, details.rstrip())


@app.get("/")
def home():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.get("/health")
def health():
    return jsonify({"ok": client is not None, "provider": "Gemini"}), (
        200 if client is not None else 503
    )


@app.errorhandler(413)
def request_too_large(error):
    app.logger.warning("Cookora request exceeded the upload limit: %s", error)
    return jsonify({"error": "That upload is too large. Please attach images totaling 8 MB or less."}), 413


@app.post("/chat")
def chat():
    if client is None:
        app.logger.error(
            "Gemini client is unavailable because GEMINI_API_KEY is unset or empty. "
            "The key value was not logged."
        )
        return jsonify({
            "error": "GEMINI_API_KEY is missing. Set it in the backend service's Environment settings."
        }), 503

    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("messages"), list):
        return jsonify({"error": "Send a JSON body with a messages array."}), 400

    cleaned_messages = []
    total_image_bytes = 0
    for message in data["messages"][-MAX_MESSAGES:]:
        if not isinstance(message, dict):
            continue
        role = message.get("role")
        content = message.get("content")
        if role not in ("user", "assistant") or not isinstance(content, str):
            continue
        content = content.strip()
        if len(content) > MAX_MESSAGE_LENGTH:
            continue

        images = message.get("images", [])
        if not isinstance(images, list) or len(images) > MAX_IMAGE_ATTACHMENTS:
            return jsonify({"error": f"Attach no more than {MAX_IMAGE_ATTACHMENTS} images per message."}), 400
        if role != "user" and images:
            return jsonify({"error": "Images can only be attached to user messages."}), 400
        if not content and not images:
            continue

        parts = [{"text": content}] if content else []
        for image in images:
            if not isinstance(image, dict):
                return jsonify({"error": "Each image attachment must include its image data and type."}), 400
            mime_type = image.get("mime_type")
            encoded_data = image.get("data")
            if not isinstance(mime_type, str) or mime_type not in ALLOWED_IMAGE_TYPES or not isinstance(encoded_data, str):
                return jsonify({"error": "Use JPEG, PNG, or WebP images."}), 400
            if len(encoded_data) > ((MAX_TOTAL_IMAGE_BYTES + 2) // 3) * 4:
                return jsonify({"error": "Images must total 8 MB or less per message."}), 400
            try:
                image_data = base64.b64decode(encoded_data, validate=True)
            except (binascii.Error, ValueError):
                return jsonify({"error": "An image attachment could not be decoded. Please try another image."}), 400
            if not image_data or total_image_bytes + len(image_data) > MAX_TOTAL_IMAGE_BYTES:
                return jsonify({"error": "Images must total 8 MB or less per message."}), 400
            total_image_bytes += len(image_data)
            parts.append(genai.types.Part.from_bytes(data=image_data, mime_type=mime_type))

        cleaned_messages.append({
            "role": "model" if role == "assistant" else "user",
            "parts": parts,
        })

    if not cleaned_messages or cleaned_messages[-1]["role"] != "user":
        return jsonify({"error": "Include a non-empty user message at the end of the conversation."}), 400

    try:
        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=MODEL,
                    contents=cleaned_messages,
                    config=genai.types.GenerateContentConfig(
                        system_instruction=COOKMATE_INSTRUCTIONS,
                        response_mime_type="application/json",
                        response_schema=RESPONSE_SCHEMA,
                    ),
                )
                break
            except errors.APIError as error:
                if attempt == 0 and error.code in TRANSIENT_GEMINI_STATUS_CODES:
                    app.logger.warning(
                        "Gemini returned HTTP %s; retrying once.",
                        error.code,
                    )
                    time.sleep(0.6)
                    continue
                raise
    except errors.APIError as error:
        log_gemini_exception(
            error,
            f"Gemini API request failed (HTTP {error.code}, status {error.status}).",
        )
        status_code = (
            503
            if error.code == 429 or error.code in TRANSIENT_GEMINI_STATUS_CODES
            else 502
        )
        return jsonify({"error": gemini_error_message(error)}), status_code
    except httpx.TransportError as error:
        log_gemini_exception(
            error,
            f"Gemini network or timeout error while calling model {MODEL}.",
        )
        return jsonify({
            "error": "Cookora couldn't reach Gemini. Check the server's network connection and try again."
        }), 503

    try:
        result = json.loads(response.text or "")
    except (TypeError, json.JSONDecodeError) as error:
        log_gemini_exception(error, "Gemini returned a response that was not valid JSON.")
        return jsonify({"error": "Cookora couldn't format that response. Please try again."}), 502

    if (
        not isinstance(result, dict)
        or not isinstance(result.get("reply"), str)
        or not result["reply"].strip()
        or not isinstance(result.get("recipes"), list)
    ):
        keys = sorted(result) if isinstance(result, dict) else "not a JSON object"
        app.logger.error(
            "Gemini returned an incomplete response (result type: %s; keys: %s).",
            type(result).__name__,
            keys,
        )
        return jsonify({"error": "Cookora couldn't format that response. Please try again."}), 502
    return jsonify({"reply": result["reply"], "recipes": result["recipes"]})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    print(f"Cookora listening on 0.0.0.0:{port}")
    print("Press Ctrl+C to stop.")
    app.run(host="0.0.0.0", port=port, debug=False)
