import OpenAI from "openai";

const apiKey = process.env.GATEWAY_API_KEY?.trim();

if (!apiKey) {
  console.error(
    "Set GATEWAY_API_KEY in .env.local: create a key on /keys",
  );
  process.exit(1);
}

const baseUrl = (
  process.env.GATEWAY_BASE_URL?.trim() || "http://localhost:3000"
).replace(/\/+$/, "");
const baseURL = `${baseUrl}/api/v1`;
const target = new URL(baseURL);
const model =
  process.env.GATEWAY_MODEL?.trim() || "groq/openai/gpt-oss-20b";

console.log(`Gateway target host: ${target.host}`);

const client = new OpenAI({
  baseURL,
  apiKey,
});

async function main() {
  const response = await client.chat.completions.create({
    model,
    messages: [
      {
        role: "user",
        content: "Say hello from the LLM gateway test.",
      },
    ],
  });

  console.log("Gateway response:");
  console.log(JSON.stringify(response, null, 2));
  console.log("\nAssistant message:");
  console.log(response.choices[0]?.message?.content ?? "(no message content)");
}

main().catch((error) => {
  console.error("Gateway test failed:");
  console.error(error);
  process.exitCode = 1;
});
