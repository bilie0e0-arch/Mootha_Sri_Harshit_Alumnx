<!--
  What this file does:
  Holds Section 4 of the official Knowledge Base: AI & ML career advice, role definitions,
  what an FDE does, practical learning roadmap, project tips, common mistakes, and career-stage advice.
-->

# AI and ML Career Advice (Alumnx AI Labs)

> Note: Practical guidance drawn from hiring and classroom experience—general advice, not a promise of any outcome.

## 4.1 Role Differences: AI Engineer vs. ML Engineer vs. Data Scientist vs. FDE
- **AI Engineer:** Builds applications on top of existing models (chatbots, agents, RAG, tool integrations). Typical tools: LLM APIs, LangChain / LangGraph, vector databases, MCP, Python, cloud.
- **ML Engineer:** Trains, optimises, and deploys machine learning models at scale. Typical tools: PyTorch / TensorFlow, MLOps, data pipelines, model serving.
- **Data Scientist:** Analyses data, builds statistical and predictive models, informs decisions. Typical tools: Python, SQL, statistics, notebooks, visualisation.
- **Forward Deployed Engineer (FDE):** A software engineer who builds and deploys AI inside a customer's real workflows and systems. Uses everything an AI engineer uses, plus customer communication and delivery.
- **Which one to aim for:** For software engineers, the fastest path is usually **AI Engineer**, and from there into **FDE** or solutions roles. ML Engineer and Data Scientist roles lean more heavily on mathematics and data.

## 4.2 What Is an FDE and Why It Is a Strong Path
An FDE works directly with a customer or business team to adapt LLMs, retrieval systems, and agents to one organisation's real data, systems, and constraints:
- Understands the customer's problem and decides whether AI is the right tool.
- Builds prototypes quickly using LLM APIs, RAG, and agents.
- Connects AI to existing systems (often via APIs or MCP servers).
- Evaluates quality, adds security/guardrails, and deploys to production.
- Feeds field learnings back to the core product team.
- Rewards engineers who can both code and communicate.

## 4.3 Practical 7-Step Roadmap for Software Engineers
1. **Get comfortable with LLM APIs:** Tokens, context windows, prompting, structured outputs; build a small chatbot on a real API.
2. **Learn RAG:** Embeddings, vector databases, chunking, retrieval over your own documents.
3. **Learn agents and tool calling:** Agents vs. workflows, frameworks, memory, and knowing when *not* to use an agent.
4. **Learn evaluation, observability, and security:** Evals, tracing, guardrails, prompt-injection defence (what separates a demo from a product).
5. **Learn MCP and integrations:** Connect agents to real tools and data sources.
6. **Deploy everything:** A deployed link beats a notebook.
7. **Build a portfolio and write about it:** 2–3 solid projects, each with a README explaining the problem, design, and trade-offs.

## 4.4 Projects That Get You Noticed
- Solve a real problem (clinic, researcher, small business—not a generic clone).
- Show the whole system (ingestion, retrieval, evaluation, deployment, monitoring—not just a prompt).
- Include evidence (a short evaluation—even 30 test questions—shows engineering maturity).
- Are deployed (live link, short demo video, clear README).
- Show variety (e.g., one agent project, one RAG project, one vision/data project).

## 4.5 Learning While Working Full Time
- Fix a protected daily schedule (even 60–90 focused minutes daily compounds).
- Learn by shipping one project at a time.
- Use live sessions and fixed deadlines for consistency.
- Apply AI to automate a boring task at work.
- Learn in public on LinkedIn or GitHub.

## 4.6 Interview Preparation
- Be ready to explain every project: why this model, why this chunk size, how you evaluated it, what failed.
- Know fundamentals: how LLMs work at a high level, embeddings, RAG vs. fine-tuning, agent failure modes.
- Practise AI system design: latency, cost, evaluation, guardrails, monitoring.
- Do mock interviews and practise communicating with non-engineers (critical for FDE roles).

## 4.7 Common Mistakes to Avoid
1. Tutorial hopping without building your own project.
2. Skipping evaluation (a demo working on three examples is not a system).
3. Chasing every new framework instead of learning underlying ideas.
4. Treating RAG and fine-tuning as the same (RAG adds knowledge at query time; fine-tuning changes behaviour—most business problems start with RAG).
5. Ignoring security (prompt injection and data leakage are real production risks).
6. Waiting until you feel ready before applying.

## 4.8 Advice by Career Stage
- **Students & freshers:** Strong programming fundamentals, 1–2 deployed projects, visible GitHub, internships/open source.
- **Early-career engineers (1–3 years):** Move quickly from tutorials to deployed projects; pair work with AI; target AI Engineer or Associate FDE roles.
- **Mid & senior engineers (4 to 8+ years):** Combine existing engineering depth with LLM, agent, RAG, and MCP skills for FDE, solutions, and AI lead roles.
- **Senior leaders & managers:** Focus on business-language learning and one small hands-on project to evaluate proposals and challenge vendors.
