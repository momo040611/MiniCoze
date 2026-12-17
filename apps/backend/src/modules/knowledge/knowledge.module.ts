import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { FileModule } from '../file/file.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { AgentKnowledgeBindingController } from './bases/agent-knowledge-binding.controller';
import { AgentKnowledgeBindingService } from './bases/agent-knowledge-binding.service';
import { KnowledgeBaseController } from './bases/knowledge-base.controller';
import { KnowledgeBaseService } from './bases/knowledge-base.service';
import { KnowledgeDocumentController } from './documents/knowledge-document.controller';
import { KnowledgeDocumentService } from './documents/knowledge-document.service';
import { DocumentTaskQueue } from './documents/document-task-queue';
import { createEmbedder } from './embedding/embedder.factory';
import { EMBEDDER_TOKEN } from './embedding/embedder.interface';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';
import { DocumentParserService } from './parsing/document-parser.service';
import { ImageDescriberService } from './parsing/image-describer.service';
import { RetrievalController } from './retrieval/retrieval.controller';
import { RetrievalService } from './retrieval/retrieval.service';

@Module({
  imports: [ConfigModule, WorkspaceModule, FileModule],
  controllers: [
    KnowledgeController,
    AgentKnowledgeBindingController,
    KnowledgeBaseController,
    KnowledgeDocumentController,
    RetrievalController,
  ],
  providers: [
    KnowledgeService,
    AgentKnowledgeBindingService,
    KnowledgeBaseService,
    KnowledgeDocumentService,
    DocumentTaskQueue,
    DocumentParserService,
    ImageDescriberService,
    RetrievalService,
    {
      provide: EMBEDDER_TOKEN,
      useFactory: createEmbedder,
      inject: [ConfigService],
    },
  ],
  exports: [RetrievalService, AgentKnowledgeBindingService, DocumentParserService],
})
export class KnowledgeModule {}
