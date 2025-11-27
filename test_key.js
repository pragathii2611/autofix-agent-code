import { GoogleGenerativeAI } from "@google/generative-ai";
import dotenv from "dotenv";

dotenv.config();

// Initialize Google AI
const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);

async function testConnection() {
  console.log("🔑 Testing API Key...");

  // Try the most common model names
  const modelsToTry = ["gemini-1.5-flash", "gemini-pro", "gemini-1.0-pro"];

  for (const modelName of modelsToTry) {
    try {
      console.log(`\n👉 Trying model: ${modelName}...`);
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent("Say hello");
      const response = await result.response;
      console.log(`✅ SUCCESS! This is the correct name: "${modelName}"`);
      return; // Stop after finding one that works
    } catch (error) {
      console.log(`❌ Failed: ${error.message.split(']')[0]}]`); // Print short error
    }
  }

  console.log("\n❌ ALL FAILED. Please check if your API Key is valid in Google AI Studio.");
}

testConnection();
