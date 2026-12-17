import OpenAI from "openai";

const apiKey = process.env.GATEWAY_API_KEY ?? "local-test-key";

const client = new OpenAI({
  baseURL: "http://localhost:3000/api/v1",
  apiKey,
});

async function main() {
  const response = await client.chat.completions.create({
    model: "groq/openai/gpt-oss-20b",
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
