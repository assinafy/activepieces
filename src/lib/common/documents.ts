import { HttpMethod } from '@activepieces/pieces-common';
import { AssinafyClient } from './client';
import { ApiDocument, assinafyFormat } from './format';
import { assinafyValues } from './values';

async function assignmentFor(client: AssinafyClient, documentId: string) {
  const path = `/documents/${assinafyValues.encodeId(documentId, 'Document')}`;
  const document = await client.request<ApiDocument>({
    method: HttpMethod.GET,
    path,
  });
  const assignmentId = document.assignment?.id;
  if (!assignmentId) {
    throw new Error(
      'This document has no signature request yet. Use Request Signatures first.'
    );
  }
  return {
    documentId: document.id,
    assignmentId,
    path: `${path}/assignments/${assinafyValues.encodeId(assignmentId, 'Assignment')}`,
  };
}

async function waitWhile({
  client,
  documentId,
  pending,
  checks,
  intervalMs,
}: {
  client: AssinafyClient;
  documentId: string;
  pending: (document: ApiDocument) => boolean;
  checks: number;
  intervalMs: number;
}): Promise<ApiDocument> {
  const path = `/documents/${assinafyValues.encodeId(documentId, 'Document')}`;
  let document = await client.request<ApiDocument>({
    method: HttpMethod.GET,
    path,
  });
  for (let attempt = 0; attempt < checks && pending(document); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    document = await client.request<ApiDocument>({
      method: HttpMethod.GET,
      path,
    });
  }
  return document;
}

async function waitUntilProcessed({
  client,
  documentId,
}: {
  client: AssinafyClient;
  documentId: string;
}): Promise<ApiDocument> {
  const document = await waitWhile({
    client,
    documentId,
    pending: (candidate) => PROCESSING.includes(candidate.status ?? ''),
    checks: PROCESSING_CHECKS,
    intervalMs: PROCESSING_CHECK_MS,
  });
  if (PROCESSING.includes(document.status ?? '')) {
    throw new Error(
      'Assinafy is still processing this document. Try again in a minute.'
    );
  }
  if (document.status === 'failed') {
    throw new Error(
      `Assinafy could not process this document (status: ${assinafyFormat.statusLabel(
        document.status
      )}). Upload it again.`
    );
  }
  return document;
}

const PROCESSING = ['uploading', 'uploaded', 'metadata_processing'];
const PROCESSING_CHECKS = 15;
const PROCESSING_CHECK_MS = 2000;

export const assinafyDocuments = {
  assignmentFor,
  waitUntilProcessed,
  waitWhile,
};
