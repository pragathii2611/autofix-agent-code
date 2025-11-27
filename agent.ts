
import express, { Request, Response } from 'express';
import { simpleGit } from 'simple-git';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { fileURLToPath } from 'url';
import { exec } from 'child_process'; 
import util from 'util';
import { Octokit } from '@octokit/rest';


import { ChatOpenAI } from '@langchain/openai';

import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { StateGraph, MessagesAnnotation, END, START } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';

// --- ESM PATH FIX ---
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const execPromise = util.promisify(exec); 
// --------------------

dotenv.config();

// 1. CONFIGURATION

const PORT = process.env.PORT || 3000;
const WORKSPACE_BASE = path.join(__dirname, 'workspace');
const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

const llm = new ChatOpenAI({
    modelName: "llama-3.3-70b-versatile", // Groq's Model
    openAIApiKey: process.env.GROQ_API_KEY, 
    configuration: {
        baseURL: "https://api.groq.com/openai/v1", // Point to Groq Servers
    },
    temperature: 0,
});

// Ensure workspace directory exists
if (!fs.existsSync(WORKSPACE_BASE)) {
    fs.mkdirSync(WORKSPACE_BASE, { recursive: true });
}

let CURRENT_REPO_PATH = '';

// 2. LOCAL EXECUTION ENGINE

class LocalRuntime {
    static async runCommand(repoPath: string, command: string) {
        try {
            console.log(`[Runtime] 💻 Executing locally: "${command}" in ${repoPath}`);
            const { stdout, stderr } = await execPromise(command, { 
                cwd: repoPath,
                timeout: 30000 
            });
            return {
                output: (stdout + stderr).trim(),
                exitCode: 0
            };
        } catch (error: any) {
            return { 
                output: (error.stdout || '') + (error.stderr || '') + (error.message || ''), 
                exitCode: error.code || 1 
            };
        }
    }
}

// 3. AGENT TOOLS

const readFileTool = tool(
    async ({ filePath }: { filePath: string }) => {
        try {
            const fullPath = path.join(CURRENT_REPO_PATH, filePath);
            if (!fullPath.startsWith(WORKSPACE_BASE)) return "Error: Access denied.";
            if (!fs.existsSync(fullPath)) return `Error: File "${filePath}" not found.`;
            return fs.readFileSync(fullPath, 'utf-8');
        } catch (e: any) {
            return `Error reading file: ${e.message}`;
        }
    },
    {
        name: "read_file",
        description: "Read the code from a file.",
        schema: z.object({ filePath: z.string() })
    }
);

const writeFileTool = tool(
    async ({ filePath, content }: { filePath: string, content: string }) => {
        try {
            const fullPath = path.join(CURRENT_REPO_PATH, filePath);
            if (!fullPath.startsWith(WORKSPACE_BASE)) return "Error: Access denied.";
            fs.writeFileSync(fullPath, content);
            return `Success: Wrote to "${filePath}".`;
        } catch (e: any) {
            return `Error writing file: ${e.message}`;
        }
    },
    {
        name: "write_file",
        description: "Write code to a file.",
        schema: z.object({ filePath: z.string(), content: z.string() })
    }
);

const runTestTool = tool(
    async ({ command }: { command: string }) => {
        const result = await LocalRuntime.runCommand(CURRENT_REPO_PATH, command);
        if (result.exitCode === 0) {
            return `COMMAND SUCCESS:\n${result.output}`;
        } else {
            return `COMMAND FAILED (Exit Code ${result.exitCode}):\n${result.output}`;
        }
    },
    {
        name: "run_test",
        description: "Execute a command (like 'npm test') locally.",
        schema: z.object({ command: z.string() })
    }
);

const tools = [readFileTool, writeFileTool, runTestTool];
const toolNode = new ToolNode(tools);

// 4. LANGGRAPH WORKFLOW

const callModel = async (state: typeof MessagesAnnotation.State) => {
    const { messages } = state;
    const modelWithTools = llm.bindTools(tools);
    const result = await modelWithTools.invoke(messages);
    return { messages: [result] };
};

const shouldContinue = (state: typeof MessagesAnnotation.State) => {
    const messages = state.messages;
    const lastMessage = messages[messages.length - 1] as AIMessage;
    if (lastMessage.tool_calls?.length) return "tools";
    return END;
};

const workflow = new StateGraph(MessagesAnnotation)
    .addNode("agent", callModel)
    .addNode("tools", toolNode)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", shouldContinue)
    .addEdge("tools", "agent");

const appAgent = workflow.compile();

// 5. SERVER & WEBHOOKS

const app = express();
app.use(express.json());

app.get('/', (req: Request, res: Response) => {
    res.send('AutoFix Agent is Running!');
});

async function createPullRequest(repoName: string, owner: string, runId: number, originalBranch: string) {
    try {
        const git = simpleGit(CURRENT_REPO_PATH);
        
        // --- NEW: CONFIGURE GIT IDENTITY ---
        console.log(`[PR] Configuring Git Identity...`);
        await git.addConfig('user.name', 'AutoFix Agent');
        await git.addConfig('user.email', 'agent@autofix.bot');
        // -----------------------------------

        const branchName = `autofix-${runId}`;

        console.log(`[PR] Creating branch ${branchName}...`);
        await git.checkoutLocalBranch(branchName);
        await git.add('.');
        await git.commit('AutoFix: Applied AI Patch');
        
        console.log(`[PR] Pushing to GitHub...`);
        await git.push('origin', branchName);

        console.log(`[PR] Opening Pull Request...`);
        const { data: pr } = await octokit.pulls.create({
            owner,
            repo: repoName,
            title: `AutoFix for Run #${runId}`,
            body: `This PR was automatically created by the AutoFix Agent.\n\nIt fixes the build failure in run #${runId}.`,
            head: branchName,
            base: originalBranch,
        });

        console.log(`PR Created Successfully: ${pr.html_url}`);
        return pr.html_url;

    } catch (error: any) {
        console.error(`[PR Error]`, error.message);
    }
}

app.post('/webhook', async (req: Request, res: Response): Promise<any> => {
    const event = req.headers['x-github-event'];
    const payload = req.body;

    if (event === 'workflow_run' && payload.action === 'completed' && payload.workflow_run.conclusion === 'failure') {
        
        const repoName = payload.repository.name;
        const owner = payload.repository.owner.login;
        const repoUrl = payload.repository.clone_url;
        const branch = payload.workflow_run.head_branch;
        const runId = payload.workflow_run.id;

        const authRepoUrl = repoUrl.replace("https://", `https://${process.env.GITHUB_TOKEN}@`);

        console.log(`\n[AutoFix] Detected Build Failure: ${repoName} (Run ID: ${runId})`);

        const repoSlug = `${repoName}-${runId}`;
        CURRENT_REPO_PATH = path.join(WORKSPACE_BASE, repoSlug);

        if (fs.existsSync(CURRENT_REPO_PATH)) fs.rmSync(CURRENT_REPO_PATH, { recursive: true, force: true });
        fs.mkdirSync(CURRENT_REPO_PATH);

        try {
            console.log(`[AutoFix] Cloning branch "${branch}"...`);
            const git = simpleGit();
            await git.clone(authRepoUrl, CURRENT_REPO_PATH, ['--branch', branch, '--single-branch']);
            console.log(`[AutoFix] Installing dependencies...`);
            await LocalRuntime.runCommand(CURRENT_REPO_PATH, 'npm install');

            console.log(`[AutoFix] Starting Investigation...`);
            const prompt = `
            The CI/CD build failed.
            1. Run 'npm test' to see the error.
            2. Read files to find the bug.
            3. Fix the code.
            4. Verify with 'npm test'.
            5. If it passes, say "FIXED".
            `;

            const result = await appAgent.invoke({
                messages: [new HumanMessage(prompt)]
            });

            const finalMessage = result.messages[result.messages.length - 1] as AIMessage;
            console.log(`\n[AutoFix] REPORT:\n${finalMessage.content}`);
            if (finalMessage.content.toString().includes("FIXED")) {
                console.log(`[AutoFix] Fix confirmed. Initiating Pull Request...`);
                await createPullRequest(repoName, owner, runId, branch);
            }

        } catch (error) {
            console.error(`[AutoFix] Fatal Error:`, error);
            
        }
    }

    res.status(200).send('Webhook Received');
});

// STARTUP
app.listen(PORT, () => {
    console.log(`AUTO-FIX AGENT LISTENING ON PORT ${PORT}`);
});