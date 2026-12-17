\pset pager off
\echo ============ USER ============
SELECT id, username, email FROM "User" WHERE username='demo';
\echo ============ WORKSPACE ============
SELECT id, name, "ownerId" FROM "Workspace" WHERE "ownerId" IN (SELECT id FROM "User" WHERE username='demo');
\echo ============ COUNTS ============
SELECT 'Agent' AS type, count(*) AS n FROM "Agent" a JOIN "User" u ON a."creatorId"=u.id WHERE u.username='demo'
UNION ALL SELECT 'Workflow', count(*) FROM "Workflow" w JOIN "User" u ON w."creatorId"=u.id WHERE u.username='demo'
UNION ALL SELECT 'KnowledgeBase', count(*) FROM "KnowledgeBase" kb JOIN "User" u ON kb."creatorId"=u.id WHERE u.username='demo'
UNION ALL SELECT 'Conversation', count(*) FROM "Conversation" c JOIN "User" u ON c."userId"=u.id WHERE u.username='demo';
\echo ============ AGENT LIST ============
SELECT a.name, a.status, a.mode, a."createdAt" FROM "Agent" a JOIN "User" u ON a."creatorId"=u.id WHERE u.username='demo' ORDER BY a."createdAt";
\echo ============ WORKFLOW LIST ============
SELECT w.name, w.status, w."createdAt" FROM "Workflow" w JOIN "User" u ON w."creatorId"=u.id WHERE u.username='demo' ORDER BY w."createdAt";
\echo ============ KNOWLEDGEBASE LIST ============
SELECT kb.name, kb."kbType", kb.status, kb."createdAt" FROM "KnowledgeBase" kb JOIN "User" u ON kb."creatorId"=u.id WHERE u.username='demo' ORDER BY kb."createdAt";
