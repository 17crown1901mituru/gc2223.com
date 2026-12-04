/**
 * chrome_prompt_api_client.js
 * Grounded in `prompt-api.md.md` (Chrome 138/148 Built-in AI Prompt API):
 * Uses `LanguageModel.availability()` and `LanguageModel.create()` with JSON Schema
 * structured output to extract UCP shopping intent locally in the browser.
 */

export async function parseShoppingIntentWithPromptApi(userUtterance) {
  if (typeof LanguageModel === 'undefined') {
    throw new Error('Chrome Built-in AI Prompt API (LanguageModel) is not available in this browser.');
  }

  const availability = await LanguageModel.availability();
  if (availability === 'unavailable') {
    throw new Error('LanguageModel is unavailable on this device.');
  }

  const session = await LanguageModel.create({
    initialPrompts: [
      {
        role: 'system',
        content: 'Extract structured UCP shopping intent (action, product query, and quantity) from the user request.'
      }
    ]
  });

  const responseSchema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['search_catalog', 'create_checkout', 'ask_business'] },
      query: { type: 'string' },
      quantity: { type: 'integer', minimum: 1 }
    },
    required: ['action', 'query', 'quantity'],
    additionalProperties: false
  };

  try {
    const resultJson = await session.prompt(userUtterance, {
      responseConstraint: responseSchema
    });
    return JSON.parse(resultJson);
  } finally {
    session.destroy();
  }
}
