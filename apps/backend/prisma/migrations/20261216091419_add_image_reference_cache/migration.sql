-- CreateTable
CREATE TABLE "ImageReferenceCache" (
    "url" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImageReferenceCache_pkey" PRIMARY KEY ("url")
);
