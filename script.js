const API_BASE_URL = ["localhost", "127.0.0.1"].includes(window.location.hostname)
    ? "http://127.0.0.1:5000"
    : "https://cookora-api.onrender.com";
const CHAT_API_URL = `${API_BASE_URL}/chat`;
const MAX_HISTORY_MESSAGES = 40;

const form = document.getElementById("chatForm");
const input = document.getElementById("userInput");
const chatBox = document.getElementById("chatBox");
const welcome = document.getElementById("welcome");
const sendButton = document.getElementById("sendButton");
const charCount = document.getElementById("charCount");
const newChatButton = document.getElementById("newChatButton");
const recipeDialog = document.getElementById("recipeDialog");
const recipeForm = document.getElementById("recipeForm");
const ingredientsInput = document.getElementById("ingredientsInput");
const attachmentInput = document.getElementById("attachmentInput");
const attachmentTray = document.getElementById("attachmentTray");
const attachmentError = document.getElementById("attachmentError");
const welcomeSubtitle = document.getElementById("welcomeSubtitle");
const welcomeSubtitleText = document.getElementById("welcomeSubtitleText");
const sidebar = document.getElementById("appSidebar");
const sidebarToggle = document.getElementById("sidebarToggle");
const sidebarScrim = document.getElementById("sidebarScrim");
const WELCOME_SUBTITLE = "I'm ready for your next recipe!";
const MAX_IMAGE_ATTACHMENTS = 3;
const MAX_TOTAL_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
let isSending = false;
let conversationHistory = [];
let selectedAttachments = [];
let welcomeHasPlayed = false;
let welcomeTypingTimer;

function finishWelcomeSubtitle() {
    window.clearTimeout(welcomeTypingTimer);
    welcomeSubtitleText.textContent = WELCOME_SUBTITLE;
    welcomeSubtitle.classList.remove("is-typing");
    welcomeHasPlayed = true;
}

function typeWelcomeSubtitle() {
    if (welcomeHasPlayed) return;
    welcomeHasPlayed = true;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        finishWelcomeSubtitle();
        return;
    }

    const characters = Array.from(WELCOME_SUBTITLE);
    let index = 0;
    welcomeSubtitle.classList.add("is-typing");

    function typeNextCharacter() {
        index += 1;
        welcomeSubtitleText.textContent = characters.slice(0, index).join("");
        if (index < characters.length) {
            welcomeTypingTimer = window.setTimeout(typeNextCharacter, 45);
        } else {
            welcomeSubtitle.classList.remove("is-typing");
        }
    }

    welcomeTypingTimer = window.setTimeout(typeNextCharacter, 780);
}

async function updateBackendStatus() {
    const indicators = document.querySelectorAll("[data-backend-status]");
    const statusText = document.getElementById("connectionStatus");
    let online = false;

    try {
        const response = await fetch(`${API_BASE_URL}/health`);
        online = response.ok;
    } catch (error) {
        console.info("Cookora backend is not available yet.");
    }

    indicators.forEach((indicator) => {
        indicator.classList.toggle("offline", !online);
        indicator.classList.toggle("checking", false);
        indicator.setAttribute("aria-label", online ? "Backend connected" : "Backend offline");
    });
    statusText.textContent = online ? "Ready to cook" : "Backend offline";
}

function updateComposer() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 130)}px`;
    charCount.textContent = `${input.value.length} / 4000`;
    sendButton.disabled = isSending || (!input.value.trim() && selectedAttachments.length === 0);
}

function setMobileSidebarOpen(open, restoreFocus = true) {
    if (!window.matchMedia("(max-width: 760px)").matches) {
        sidebar.classList.remove("is-open");
        sidebarScrim.hidden = true;
        sidebarToggle.setAttribute("aria-expanded", "false");
        sidebarToggle.setAttribute("aria-label", "Open navigation");
        return;
    }

    sidebar.classList.toggle("is-open", open);
    sidebarScrim.hidden = !open;
    sidebarToggle.setAttribute("aria-expanded", String(open));
    sidebarToggle.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");

    if (open) {
        newChatButton.focus();
    } else if (restoreFocus) {
        sidebarToggle.focus();
    }
}

function readImageAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener("load", () => {
            if (typeof reader.result === "string") {
                resolve(reader.result);
            } else {
                reject(new Error(`Couldn't read ${file.name} as an image.`));
            }
        }, { once: true });
        reader.addEventListener("error", () => {
            reject(reader.error || new Error(`Couldn't read ${file.name}.`));
        }, { once: true });
        reader.readAsDataURL(file);
    });
}

function showAttachmentError(message) {
    attachmentError.textContent = message;
    attachmentError.hidden = !message;
}

function updateAttachmentTray() {
    attachmentTray.replaceChildren();
    attachmentTray.hidden = selectedAttachments.length === 0;

    selectedAttachments.forEach((attachment, index) => {
        const preview = document.createElement("div");
        preview.className = "attachment-preview";

        const image = document.createElement("img");
        image.src = attachment.dataUrl;
        image.alt = `Selected food image: ${attachment.name}`;

        const name = document.createElement("span");
        name.textContent = attachment.name;

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "remove-attachment";
        removeButton.setAttribute("aria-label", `Remove ${attachment.name}`);
        removeButton.textContent = "×";
        removeButton.addEventListener("click", () => {
            selectedAttachments.splice(index, 1);
            updateAttachmentTray();
            updateComposer();
        });

        preview.append(image, name, removeButton);
        attachmentTray.appendChild(preview);
    });
}

async function addSelectedImages(files) {
    showAttachmentError("");
    let totalBytes = selectedAttachments.reduce((total, attachment) => total + attachment.size, 0);

    for (const file of files) {
        if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
            showAttachmentError("Please choose a JPEG, PNG, or WebP food image.");
            continue;
        }
        if (file.size === 0) {
            showAttachmentError(`${file.name} is empty. Choose another image.`);
            continue;
        }
        if (selectedAttachments.length >= MAX_IMAGE_ATTACHMENTS) {
            showAttachmentError(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} images per message.`);
            break;
        }
        if (totalBytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
            showAttachmentError("Images must total 8 MB or less per message.");
            break;
        }

        try {
            const dataUrl = await readImageAsDataUrl(file);
            selectedAttachments.push({
                name: file.name,
                mimeType: file.type,
                size: file.size,
                dataUrl
            });
            totalBytes += file.size;
        } catch (error) {
            showAttachmentError(error.message);
            console.error("Cookora couldn't read an image attachment:", error);
        }
    }

    updateAttachmentTray();
    updateComposer();
}

function createMessageAvatar(role) {
    const avatar = document.createElement("span");
    avatar.className = "message-avatar";
    avatar.setAttribute("aria-hidden", "true");

    if (role === "user") {
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("focusable", "false");

        const head = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        head.setAttribute("cx", "12");
        head.setAttribute("cy", "8");
        head.setAttribute("r", "3.2");
        head.setAttribute("fill", "currentColor");

        const shoulders = document.createElementNS("http://www.w3.org/2000/svg", "path");
        shoulders.setAttribute("d", "M5.2 20c.5-3.6 3.1-5.8 6.8-5.8s6.3 2.2 6.8 5.8");
        shoulders.setAttribute("fill", "currentColor");
        shoulders.setAttribute("stroke", "currentColor");
        shoulders.setAttribute("stroke-linecap", "round");
        shoulders.setAttribute("stroke-linejoin", "round");

        icon.append(head, shoulders);
        avatar.appendChild(icon);
    } else {
        const mascot = document.createElement("img");
        mascot.src = "chef-mascot.png";
        mascot.alt = "";
        avatar.appendChild(mascot);
    }

    return avatar;
}

function addMessage(text, role, options = {}) {
    const message = document.createElement("div");
    message.className = `message ${role}${options.error ? " error" : ""}`;

    const avatar = createMessageAvatar(role);

    const content = document.createElement("div");
    content.className = "message-content";
    if (text) {
        content.appendChild(document.createTextNode(text));
    }
    if (Array.isArray(options.images)) {
        const images = document.createElement("div");
        images.className = "message-attachments";
        options.images.forEach((attachment) => {
            const image = document.createElement("img");
            image.src = attachment.dataUrl;
            image.alt = `Attached food image: ${attachment.name}`;
            images.appendChild(image);
        });
        content.appendChild(images);
    }

    message.append(avatar, content);
    chatBox.appendChild(message);
    chatBox.scrollTop = chatBox.scrollHeight;
    return message;
}

function addRecipeCards(recipes) {
    if (!Array.isArray(recipes) || recipes.length === 0) return;

    const collection = document.createElement("section");
    collection.className = "recipe-collection";
    collection.setAttribute("aria-label", "Suggested recipes");

    recipes.forEach((recipe) => {
        const card = document.createElement("article");
        card.className = "recipe-card";

        const header = document.createElement("div");
        header.className = "recipe-card-header";
        const headingGroup = document.createElement("div");
        const title = document.createElement("h3");
        title.textContent = recipe.name || "Kitchen recipe";
        const category = document.createElement("span");
        category.className = "recipe-category";
        category.textContent = [recipe.category, recipe.diet].filter(Boolean).join(" · ");
        headingGroup.append(title, category);

        const match = document.createElement("span");
        match.className = "recipe-match";
        const matchPercent = Number(recipe.match_percentage);
        match.textContent = Number.isFinite(matchPercent) ? `${Math.max(0, Math.min(100, matchPercent))}% match` : "Recipe";
        header.append(headingGroup, match);
        card.appendChild(header);

        const timing = document.createElement("p");
        timing.className = "recipe-timing";
        timing.textContent = `Prep ${recipe.prep_time || "—"}  ·  Cook ${recipe.cook_time || "—"}  ·  Serves ${recipe.servings || "—"}`;
        card.appendChild(timing);

        const ingredientsHeading = document.createElement("h4");
        ingredientsHeading.textContent = "Ingredients";
        card.appendChild(ingredientsHeading);
        const ingredientsList = document.createElement("ul");
        ingredientsList.className = "recipe-ingredients";
        (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).forEach((ingredient) => {
            const item = document.createElement("li");
            const name = document.createElement("span");
            name.className = "ingredient-name";
            name.textContent = `${ingredient.quantity || ""} ${ingredient.name || ""}`.trim();
            const availability = document.createElement("span");
            availability.className = ingredient.available ? "ingredient-available" : "ingredient-needed";
            availability.textContent = ingredient.available ? "Have it" : "Need it";
            item.append(name, availability);
            ingredientsList.appendChild(item);
        });
        card.appendChild(ingredientsList);

        const instructions = document.createElement("details");
        instructions.className = "recipe-details";
        instructions.open = recipes.length === 1;
        const instructionsSummary = document.createElement("summary");
        instructionsSummary.textContent = "Step-by-step instructions";
        instructions.appendChild(instructionsSummary);
        const steps = document.createElement("ol");
        (Array.isArray(recipe.instructions) ? recipe.instructions : []).forEach((step) => {
            const item = document.createElement("li");
            item.textContent = step;
            steps.appendChild(item);
        });
        instructions.appendChild(steps);
        card.appendChild(instructions);

        [["Cooking tips", recipe.tips], ["Easy substitutions", recipe.substitutions]].forEach(([label, values]) => {
            if (!Array.isArray(values) || values.length === 0) return;
            const section = document.createElement("div");
            section.className = "recipe-notes";
            const heading = document.createElement("h4");
            heading.textContent = label;
            const list = document.createElement("ul");
            values.forEach((value) => {
                const item = document.createElement("li");
                item.textContent = value;
                list.appendChild(item);
            });
            section.append(heading, list);
            card.appendChild(section);
        });

        collection.appendChild(card);
    });

    chatBox.appendChild(collection);
    chatBox.scrollTop = chatBox.scrollHeight;
}

function addTypingIndicator() {
    const message = document.createElement("div");
    message.className = "message cooking-message";
    const cookingMessages = [
        "Your little chef is thinking...",
        "Preparing something delicious...",
        "Mixing the perfect recipe..."
    ];
    message.setAttribute("aria-label", cookingMessages[0]);

    const avatar = createMessageAvatar("assistant");

    const content = document.createElement("div");
    content.className = "message-content";
    const status = document.createElement("div");
    status.className = "cooking-status";
    status.setAttribute("role", "status");

    const dots = document.createElement("div");
    dots.className = "typing-indicator";
    dots.setAttribute("aria-hidden", "true");
    dots.append(document.createElement("span"), document.createElement("span"), document.createElement("span"));

    const statusText = document.createElement("span");
    statusText.textContent = cookingMessages[0];
    status.append(dots, statusText);
    content.appendChild(status);

    message.append(avatar, content);
    chatBox.appendChild(message);
    chatBox.scrollTop = chatBox.scrollHeight;

    let messageIndex = 0;
    const rotationTimer = window.setInterval(() => {
        messageIndex = (messageIndex + 1) % cookingMessages.length;
        statusText.textContent = cookingMessages[messageIndex];
        message.setAttribute("aria-label", cookingMessages[messageIndex]);
    }, 1800);

    return {
        remove() {
            window.clearInterval(rotationTimer);
            message.remove();
        }
    };
}

async function sendMessage(messageText) {
    const typedMessage = messageText.trim();
    if ((!typedMessage && selectedAttachments.length === 0) || isSending) return;

    finishWelcomeSubtitle();
    welcome.hidden = true;
    const message = typedMessage || "Please help me with this food image.";
    const attachments = selectedAttachments.slice();
    const imagePayload = attachments.map((attachment) => ({
        mime_type: attachment.mimeType,
        data: attachment.dataUrl.slice(attachment.dataUrl.indexOf(",") + 1)
    }));
    const priorHistory = imagePayload.length
        ? conversationHistory.map((entry) => {
            if (!Array.isArray(entry.images) || entry.images.length === 0) return entry;
            const messageWithoutImages = { ...entry };
            delete messageWithoutImages.images;
            return messageWithoutImages;
        })
        : conversationHistory;
    const userMessage = { role: "user", content: message };
    if (imagePayload.length) userMessage.images = imagePayload;
    const historyMessages = [...priorHistory, userMessage].slice(-MAX_HISTORY_MESSAGES);
    const messages = historyMessages;

    addMessage(message, "user", { images: attachments });
    selectedAttachments = [];
    updateAttachmentTray();
    showAttachmentError("");
    input.value = "";
    isSending = true;
    updateComposer();
    input.focus();

    const typing = addTypingIndicator();

    try {
        const response = await fetch(CHAT_API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ messages })
        });

        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().includes("json")) {
            const detail = response.status === 404 || response.status === 405
                ? "Chat is unavailable on this GitHub Pages site because the Flask backend is not hosted here."
                : `Cookora returned an unexpected response (HTTP ${response.status}).`;
            throw new Error(detail);
        }

        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || `The Cookora server returned ${response.status}.`);
        }
        if (typeof data.reply !== "string" || !data.reply.trim()) {
            throw new Error("Cookora received an empty reply.");
        }

        typing.remove();
        addMessage(data.reply, "assistant");
        addRecipeCards(data.recipes);
        const recipeContext = Array.isArray(data.recipes) && data.recipes.length
            ? `\n\nRecipes provided: ${JSON.stringify(data.recipes)}`
            : "";
        conversationHistory = [...historyMessages, { role: "assistant", content: `${data.reply}${recipeContext}` }].slice(-MAX_HISTORY_MESSAGES);
    } catch (error) {
        typing.remove();
        const detail = error instanceof TypeError
            ? "Couldn't connect to Cookora. Check that the backend is running and try again."
            : error.message;
        addMessage(detail, "assistant", { error: true });
        console.error("Cookora request failed:", error);
    } finally {
        isSending = false;
        updateComposer();
        input.focus();
    }
}

function resetConversation() {
    if (isSending) return;
    setMobileSidebarOpen(false, false);
    chatBox.replaceChildren();
    conversationHistory = [];
    selectedAttachments = [];
    updateAttachmentTray();
    showAttachmentError("");
    finishWelcomeSubtitle();
    welcome.classList.add("intro-complete");
    welcome.hidden = false;
    input.value = "";
    recipeForm.reset();
    document.getElementById("servingsInput").value = "2";
    updateComposer();
    input.focus();
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage(input.value);
});

input.addEventListener("input", updateComposer);
input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
    }
});

document.getElementById("openRecipeDialog").addEventListener("click", () => recipeDialog.showModal());
document.getElementById("closeRecipeDialog").addEventListener("click", () => recipeDialog.close());
document.getElementById("cancelRecipeDialog").addEventListener("click", () => recipeDialog.close());
document.getElementById("attachButton").addEventListener("click", () => attachmentInput.click());
attachmentInput.addEventListener("change", async () => {
    await addSelectedImages(Array.from(attachmentInput.files || []));
    attachmentInput.value = "";
});

recipeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!recipeForm.reportValidity()) return;

    const category = document.getElementById("categoryInput").value;
    const diet = document.getElementById("dietInput").value;
    const time = document.getElementById("timeInput").value;
    const servings = document.getElementById("servingsInput").value;
    const preferences = [
        `Available ingredients: ${ingredientsInput.value.trim()}.`,
        `Recipe category: ${category}.`,
        `Diet preference: ${diet}.`,
        `Spice level: ${document.getElementById("spiceInput").value}.`,
        `Available cooking time: ${time ? `${time} minutes` : "flexible"}.`,
        `Servings: ${servings}.`,
        `Budget-friendly: ${document.getElementById("budgetInput").checked ? "yes" : "not required"}.`,
        "Suggest recipes that use as many of my available ingredients as possible and list any extra ingredients I need."
    ];

    recipeDialog.close();
    sendMessage(preferences.join("\n"));
});

newChatButton.addEventListener("click", resetConversation);

sidebarToggle.addEventListener("click", () => {
    setMobileSidebarOpen(!sidebar.classList.contains("is-open"));
});
sidebarScrim.addEventListener("click", () => setMobileSidebarOpen(false));
window.addEventListener("resize", () => setMobileSidebarOpen(false, false));

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sidebar.classList.contains("is-open")) {
        setMobileSidebarOpen(false);
        return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        resetConversation();
    }
});

document.querySelectorAll("[data-prompt]").forEach((button) => {
    button.addEventListener("click", () => sendMessage(button.dataset.prompt || ""));
});

updateComposer();
updateBackendStatus();
typeWelcomeSubtitle();
