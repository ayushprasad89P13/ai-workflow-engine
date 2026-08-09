# Mini n8n - Serverless Workflow Engine

A robust, multi-tenant serverless workflow engine built on Next.js, Node.js, and Hasura GraphQL. This project demonstrates a complete event-driven architecture, implementing a Layer 1 (Hasura RLS) and Layer 2 (Serverless API Gate) zero-trust security model.

## Prerequisites

- [Docker](https://www.docker.com/) and Docker Compose
- [Node.js](https://nodejs.org/) (v18+)
- [Nhost CLI](https://docs.nhost.io/platform/cli) (Recommended) or standard Docker Compose.
- A [Groq API Key](https://console.groq.com/keys) for LLM step execution.

## Local Environment Setup

1. **Clone and Configure Env**
   Copy the example environment file in the `functions/` directory:
   ```bash
   cp functions/.env.example functions/.env
   ```
   Add your Groq API Key to `functions/.env`:
   ```env
   GROQ_API_KEY=your_groq_api_key_here
   ```

2. **Start the Backend (Hasura + Postgres)**
   The primary method to run this stack locally is using the Nhost CLI:
   ```bash
   nhost up
   ```
   *Fallback*: If the Nhost CLI is unavailable or fails, use the standalone Docker Compose setup located in the `docker/` directory:
   ```bash
   cd docker && docker-compose up -d
   ```

3. **Install Dependencies and Start the Frontend**
   In a new terminal window, navigate to the `frontend/` directory:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

4. **Access the Application**
   - **Frontend App**: [http://localhost:3000](http://localhost:3000)
   - **Hasura Console**: The Nhost CLI will output the local console URL (usually `http://localhost:1337`).

## Testing and Development

- **Local Execution and Mock Tests**: Run the integration cycle script to test serverless programmatic gating and execution workflows locally without the Hasura engine.
  ```bash
  cd functions
  npm run ts-node test-cycles.ts
  ```

- **Building for Production**:
  ```bash
  cd frontend && npm run build
  ```
