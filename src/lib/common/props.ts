import { Property, tryCatch } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { AssinafyAuthValue, AssinafyClient, assinafyApi } from './client';
import { assinafyConstants } from './constants';
import { ApiDocument, ApiSigner, ApiTemplate, assinafyFormat } from './format';
import { assinafyValues } from './values';

async function loadOptions({
  auth,
  what,
  load,
}: {
  auth: AssinafyAuthValue | undefined;
  what: string;
  load: (client: AssinafyClient) => Promise<{ label: string; value: string }[]>;
}) {
  if (!auth) {
    return {
      disabled: true,
      options: [],
      placeholder: 'Connect your Assinafy account first.',
    };
  }
  const { data: options, error } = await tryCatch(() =>
    load(assinafyApi.forAuth(auth))
  );
  if (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      disabled: true,
      options: [],
      placeholder: `Could not load ${what}: ${reason}`,
    };
  }
  return {
    disabled: false,
    options,
    placeholder: options.length ? undefined : `No ${what} found.`,
  };
}

function signerLabel(signer: ApiSigner): string {
  const contact = signer.email ?? signer.whatsapp_phone_number;
  return contact
    ? `${signer.full_name ?? signer.id} (${contact})`
    : (signer.full_name ?? signer.id);
}

function documentDropdown(description: string) {
  return Property.Dropdown({
    auth: assinafyAuth,
    displayName: 'Document',
    description,
    required: true,
    refreshers: [],
    refreshOnSearch: true,
    options: async ({ auth }, { searchValue }) =>
      loadOptions({
        auth,
        what: 'documents',
        load: async (client) => {
          const documents = await client.list<ApiDocument>({
            method: HttpMethod.GET,
            path: await client.accountPath('/documents'),
            queryParams: {
              search: searchValue,
              sort: '-updated_at',
              'per-page': assinafyConstants.pageSize,
            },
          });
          return documents.map((document) => ({
            label: `${document.name ?? document.id} (${
              assinafyFormat.statusLabel(document.status) ?? 'unknown status'
            })`,
            value: document.id,
          }));
        },
      }),
  });
}

function templateDropdown(description: string) {
  return Property.Dropdown({
    auth: assinafyAuth,
    displayName: 'Template',
    description,
    required: true,
    refreshers: [],
    refreshOnSearch: true,
    options: async ({ auth }, { searchValue }) =>
      loadOptions({
        auth,
        what: 'templates',
        load: async (client) => {
          const templates = await client.list<ApiTemplate>({
            method: HttpMethod.GET,
            path: await client.accountPath('/templates'),
            queryParams: {
              search: searchValue,
              'per-page': assinafyConstants.pageSize,
            },
          });
          return templates.map((template) => ({
            label: template.name ?? template.document_name ?? template.id,
            value: template.id,
          }));
        },
      }),
  });
}

function signerDropdown(description: string) {
  return Property.Dropdown({
    auth: assinafyAuth,
    displayName: 'Signer',
    description,
    required: true,
    refreshers: [],
    refreshOnSearch: true,
    options: async ({ auth }, { searchValue }) =>
      loadOptions({
        auth,
        what: 'signers',
        load: async (client) => {
          const signers = await client.list<ApiSigner>({
            method: HttpMethod.GET,
            path: await client.accountPath('/signers'),
            queryParams: {
              search: searchValue,
              'per-page': assinafyConstants.pageSize,
            },
          });
          return signers.map((signer) => ({
            label: signerLabel(signer),
            value: signer.id,
          }));
        },
      }),
  });
}

function documentSignerDropdown(description: string) {
  return Property.Dropdown({
    auth: assinafyAuth,
    displayName: 'Signer',
    description,
    required: true,
    refreshers: ['document'],
    options: async ({ auth, document }) => {
      if (auth && typeof document !== 'string') {
        return {
          disabled: true,
          options: [],
          placeholder: 'Select a document first.',
        };
      }
      return loadOptions({
        auth,
        what: 'signers on this document',
        load: async (client) => {
          const found = await client.request<ApiDocument>({
            method: HttpMethod.GET,
            path: `/documents/${assinafyValues.encodeId(String(document), 'Document')}`,
          });
          return (found.assignment?.signers ?? []).map((signer) => ({
            label: signerLabel(signer),
            value: signer.id,
          }));
        },
      });
    },
  });
}

export const assinafyProps = {
  idempotencyKey: Property.ShortText({
    displayName: 'Idempotency Key',
    description:
      'Map a unique key for each new request. Reuse it only to retry that same request after a lost response.',
    required: false,
    advanced: true,
  }),
  expandDocument: Property.Checkbox({
    displayName: 'Include Document',
    description: 'Include the original API document object with each contract.',
    required: false,
    defaultValue: false,
  }),
  team: Property.ShortText({
    displayName: 'Team ID',
    description:
      'File the document under a team. Team templates keep their team. Otherwise, leave empty for workspace-wide visibility.',
    required: false,
    advanced: true,
  }),
  maxTotalCredits: Property.Number({
    displayName: 'Maximum Total Credits',
    description:
      'Reject the request if it would cost more credits than this amount. Zero permits only free requests.',
    required: false,
    min: 0,
    advanced: true,
  }),
  requireSignatureImage: Property.Checkbox({
    displayName: 'Require Signature Image',
    description:
      'Require each signer to have a signature image before signing. Digital certificate signers do not need one.',
    required: false,
    advanced: true,
  }),
  hideSigners: Property.Checkbox({
    displayName: 'Hide Signers from Each Other',
    description:
      'On paid plans, signers do not see who else signs, approves or receives a copy. Not available with digital certificate signers.',
    required: false,
    advanced: true,
  }),
  hideSignerCount: Property.Checkbox({
    displayName: 'Hide Signer Count',
    description:
      'Also hide how many people sign. Requires Hide Signers from Each Other.',
    required: false,
    advanced: true,
  }),
  envelope: Property.ShortText({
    displayName: 'Envelope ID',
    description: 'Map the ID returned by Create Envelope or Find Envelopes.',
    required: true,
  }),
  document: documentDropdown,
  documentSigner: documentSignerDropdown,
  signer: signerDropdown,
  template: templateDropdown,
};
