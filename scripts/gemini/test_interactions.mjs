import { GoogleGenAI } from "@google/genai";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error("GEMINI_API_KEY is not set. Create one at https://aistudio.google.com/apikey and set it in your environment or AI Studio Secrets.");
  process.exit(1);
}

const model = process.env.GEMINI_MODEL || "gemini-4-carbon";
const client = new GoogleGenAI({ apiKey });

const interaction = await client.interactions.create({
  model,
  input: "Reply with a short confirmation that the Gemini Interactions API connection is working.",
});

console.log("Interaction ID:", interaction.id ?? "(none)");
console.log("Reply:", interaction.output_text ?? interaction.outputText ?? JSON.stringify(interaction, null, 2));
