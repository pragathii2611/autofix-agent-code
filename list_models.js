import { GoogleGenerativeAI } from "@google/generative-ai";
import dotenv from "dotenv";

dotenv.config();

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);

async function listModels() {
  try {
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
    console.log("Checking API Key access...");
    
    // Attempt a basic generation to verify access
    const result = await model.generateContent("Hello, are you there?");
    console.log("✅ SUCCESS! You have access to: gemini-1.5-flash");
    console.log("Response:", result.response.text());
    
  } catch (error) {
    console.log("\n❌ ERROR DETAILED REPORT:");
    console.log("-------------------------");
    console.log("Status:", error.status);
    console.log("Message:", error.message);
    
    if (error.message.includes("API key not valid")) {
      console.log("👉 CAUSE: Your API Key is invalid.");
    } else if (error.message.includes("Not Found")) {
      console.log("👉 CAUSE: The model name is wrong OR your key doesn't have permissions.");
    }
  }
}

listModels();
