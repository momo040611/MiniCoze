-- CreateEnum
CREATE TYPE "KnowledgeBaseType" AS ENUM ('TEXT', 'TABLE', 'IMAGE');

-- AlterTable
ALTER TABLE "KnowledgeBase" ADD COLUMN "kbType" "KnowledgeBaseType" NOT NULL DEFAULT 'TEXT';

-- CreateTable
CREATE TABLE "KnowledgeTable" (
    "id" TEXT NOT NULL,
    "knowledgeBaseId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "worksheet" TEXT NOT NULL,
    "headers" JSONB NOT NULL,
    "rows" JSONB NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeTable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentVariable" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'text',
    "defaultValue" TEXT,
    "scope" TEXT NOT NULL DEFAULT 'agent',
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentVariable_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnowledgeTable_knowledgeBaseId_idx" ON "KnowledgeTable"("knowledgeBaseId");

-- CreateIndex
CREATE INDEX "KnowledgeTable_documentId_idx" ON "KnowledgeTable"("documentId");

-- CreateIndex
CREATE INDEX "AgentVariable_agentId_idx" ON "AgentVariable"("agentId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentVariable_agentId_name_key" ON "AgentVariable"("agentId", "name");

-- AddForeignKey
ALTER TABLE "KnowledgeTable" ADD CONSTRAINT "KnowledgeTable_knowledgeBaseId_fkey" FOREIGN KEY ("knowledgeBaseId") REFERENCES "KnowledgeBase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeTable" ADD CONSTRAINT "KnowledgeTable_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentVariable" ADD CONSTRAINT "AgentVariable_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
