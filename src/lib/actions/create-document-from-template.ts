import {
  createAction,
  InputPropertyMap,
  Property,
} from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import {
  AssinafyAuthValue,
  AssinafyClient,
  assinafyApi,
} from '../common/client';
import { assinafyConstants } from '../common/constants';
import { ApiDocument, ApiTemplate, assinafyFormat } from '../common/format';
import { assinafyProps } from '../common/props';
import { assinafySigners } from '../common/signers';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

async function findTemplate({
  client,
  templateId,
}: {
  client: AssinafyClient;
  templateId: string;
}): Promise<ApiTemplate | undefined> {
  const templates = await client.listAll<ApiTemplate>({
    request: {
      method: HttpMethod.GET,
      path: await client.accountPath('/templates'),
    },
    maxItems: Number.MAX_SAFE_INTEGER,
    until: (template) => template.id === templateId,
  });
  return templates.find((template) => template.id === templateId);
}

function isEditorRole(role: TemplateRole): boolean {
  return role.assignment_type?.toLowerCase() === 'editor';
}

function isCopyReceiverRole(role: TemplateRole): boolean {
  return role.assignment_type?.toLowerCase() === 'copyreceiver';
}

function isSigningRole(role: TemplateRole): boolean {
  return !isEditorRole(role) && !isCopyReceiverRole(role);
}

function templateEditorFields(template: ApiTemplate | undefined) {
  const editorRoleIds = new Set(
    (template?.roles ?? []).filter(isEditorRole).map((role) => role.id)
  );
  return (template?.pages ?? [])
    .flatMap((page) => page.fields ?? [])
    .filter((field) => editorRoleIds.has(field.role_id));
}

async function loadTemplate({
  auth,
  template,
}: {
  auth: AssinafyAuthValue | undefined;
  template: unknown;
}): Promise<ApiTemplate | undefined> {
  if (!auth || typeof template !== 'string' || template === '') {
    return undefined;
  }
  return findTemplate({
    client: assinafyApi.forAuth(auth),
    templateId: template,
  });
}

function roleInputs(role: TemplateRole): [string, InputPropertyMap[string]][] {
  const roleName = role.name ?? role.id;
  return [
    [
      `embedded_${role.id}`,
      Property.Checkbox({
        displayName: `${roleName}: Embedded Signing`,
        description:
          'Sign inside your application using Create Embed Session. Requires the Embed feature, an allowed origin and Email or WhatsApp verification. Ignored for copy receivers.',
        required: false,
      }),
    ],
    [
      `email_${role.id}`,
      Property.ShortText({
        displayName: `${roleName}: Email`,
        description: 'Existing signers are matched by this email',
        required: false,
        placeholder: 'maria@example.com',
      }),
    ],
    [
      `whatsapp_${role.id}`,
      Property.ShortText({
        displayName: `${roleName}: WhatsApp Number`,
        description: 'International format with country code',
        required: false,
        placeholder: '+5548999990000',
      }),
    ],
    [
      `name_${role.id}`,
      Property.ShortText({
        displayName: `${roleName}: Full Name`,
        description:
          'Needed for new signers and for signers given only by WhatsApp number',
        required: false,
        placeholder: 'Maria Silva',
      }),
    ],
    [
      `cpf_${role.id}`,
      Property.ShortText({
        displayName: `${roleName}: CPF or CNPJ`,
        description:
          'CPF required for biometric verification; CPF or CNPJ for digital certificates. Saved only on new signers; use Update Signer for existing ones',
        required: false,
        placeholder: '390.533.447-05',
      }),
    ],
    [
      `verification_${role.id}`,
      Property.StaticDropdown({
        displayName: `${roleName}: Verification`,
        description:
          'Defaults to email, or to WhatsApp when only a WhatsApp number is given',
        required: false,
        options: {
          disabled: false,
          options: assinafyConstants.signerVerificationOptions,
        },
      }),
    ],
    [
      `step_${role.id}`,
      Property.ShortText({
        displayName: `${roleName}: Signing Order`,
        description: 'Optional whole number starting at 1',
        required: false,
        placeholder: '1',
      }),
    ],
  ];
}

export const createDocumentFromTemplate = createAction({
  auth: assinafyAuth,
  name: 'create_document_from_template',
  classification: 'WRITE',
  displayName: 'Create Document from Template',
  description:
    'Queues a document from a template. Use Get Document or the assignment_created and document_processing_failed events to confirm the outcome.',
  audience: 'both',
  aiMetadata: {
    description:
      'Generate a new Assinafy document from a ready template and send it for signature in one step, filling signer roles with contacts given by email or WhatsApp (created if missing) and every editor field. Copy receiver roles are optional. Use Upload Document plus Request Signatures for a PDF that is not a template. Reuse the original idempotency key and inputs when retrying a send.',
    idempotent: false,
  },
  outputSchema: assinafyOutputSchemas.document,
  props: {
    template: assinafyProps.template(
      'The template to use. Only templates with status "ready" can generate documents.'
    ),
    signers: Property.DynamicProperties({
      auth: assinafyAuth,
      displayName: 'Signers',
      description:
        'Who fills each role of the template. Existing signers are matched by email; new ones need a full name. Leave copy receiver roles empty when no copy is needed.',
      required: true,
      refreshers: ['template'],
      props: async ({ auth, template }): Promise<InputPropertyMap> => {
        const found = await loadTemplate({ auth, template });
        const roles = (found?.roles ?? []).filter(
          (role) => !isEditorRole(role)
        );
        return Object.fromEntries(roles.flatMap(roleInputs));
      },
    }),
    sign_as: Property.DynamicProperties({
      auth: assinafyAuth,
      displayName: 'Signer Capacities',
      description:
        'Choose how each signing role appears on the certificate page. Defaults to ordinary signing.',
      required: false,
      refreshers: ['template'],
      props: async ({ auth, template }): Promise<InputPropertyMap> => {
        const found = await loadTemplate({ auth, template });
        return Object.fromEntries(
          (found?.roles ?? []).filter(isSigningRole).map((role) => [
            role.id,
            Property.StaticDropdown({
              displayName: role.name ?? role.id,
              required: false,
              options: { options: assinafyConstants.capacityOptions },
            }),
          ])
        );
      },
    }),
    editor_fields: Property.DynamicProperties({
      auth: assinafyAuth,
      displayName: 'Template Fields',
      description:
        'Fill in every editor field before sending. These values are written into the document and are shown only for templates with editor fields. For a checkbox field, map a boolean true.',
      required: false,
      refreshers: ['template'],
      props: async ({ auth, template }): Promise<InputPropertyMap> => {
        const found = await loadTemplate({ auth, template });
        return Object.fromEntries(
          templateEditorFields(found).map((field) => [
            `field_${field.field_id}`,
            Property.ShortText({
              displayName: field.label || 'Field',
              required: true,
            }),
          ])
        );
      },
    }),
    idempotency_key: assinafyProps.idempotencyKey,
    max_total_credits: assinafyProps.maxTotalCredits,
    team_id: assinafyProps.team,
    require_signature_image: assinafyProps.requireSignatureImage,
    hide_signers: assinafyProps.hideSigners,
    hide_signer_count: assinafyProps.hideSignerCount,
    document_name: Property.ShortText({
      displayName: 'Document Name',
      description:
        'Name of the new document, e.g. "Contract - Maria Silva.pdf". Defaults to the template name.',
      required: false,
      placeholder: 'Contract - Maria Silva.pdf',
      advanced: true,
    }),
    message: Property.LongText({
      displayName: 'Message',
      description: 'Text added to the invitation sent to the signers.',
      required: false,
      advanced: true,
    }),
    expires_at: Property.DateTime({
      displayName: 'Deadline',
      description:
        'When the request expires, at least one hour from now, e.g. 2027-12-31T18:00:00-03:00. Leave empty for no deadline.',
      required: false,
      advanced: true,
    }),
    tags: Property.Array({
      displayName: 'Tags',
      description:
        'Tag names to add to the document, e.g. "Contracts". Missing tags are created.',
      required: false,
      advanced: true,
    }),
  },
  async run({ auth, propsValue }) {
    assinafyValues.validateCreditLimit(propsValue.max_total_credits);
    const signatureImage = propsValue.require_signature_image;
    assinafyValues.validateBoolean({
      value: signatureImage,
      label: 'Require Signature Image',
    });
    const idempotencyKey = assinafyValues.idempotencyKey(
      propsValue.idempotency_key
    );
    const tags = assinafyValues.textList(propsValue.tags);
    if (tags.some((tag) => [...tag.replace(/\s+/g, ' ')].length > 64)) {
      throw new Error('Use tag names of at most 64 characters.');
    }
    const encodedTemplateId = assinafyValues.encodeId(
      propsValue.template,
      'Template'
    );
    const client = assinafyApi.forAuth(auth);
    const template = await findTemplate({
      client,
      templateId: propsValue.template.trim(),
    });
    if (!template) {
      throw new Error('The selected template was not found in this workspace.');
    }
    if (template.status?.toLowerCase() !== 'ready') {
      throw new Error(
        'This template is not ready. Wait for processing to finish in Assinafy.'
      );
    }
    const teamId = propsValue.team_id?.trim();
    if (template.team_id && teamId && template.team_id !== teamId) {
      throw new Error(
        'Use the team of the selected template or leave Team ID empty.'
      );
    }
    const roleValues = propsValue.signers ?? {};
    const read = (key: string) =>
      assinafyValues.readText({ record: roleValues, key });
    const roles = (template.roles ?? []).filter(
      (role) =>
        !isEditorRole(role) &&
        (!isCopyReceiverRole(role) ||
          ['email', 'whatsapp', 'name', 'cpf'].some((key) =>
            read(`${key}_${role.id}`)
          ))
    );
    const signingRoles = roles.filter(isSigningRole);
    if (!signingRoles.length) {
      throw new Error(
        'This template has no signer roles. Add one in Assinafy before sending documents from it.'
      );
    }
    const capacities = propsValue.sign_as ?? {};
    if (
      !assinafyValues.isRecord(capacities) ||
      Object.entries(capacities).some(
        ([id, value]) =>
          value != null &&
          value !== '' &&
          !signingRoles.some((role) => role.id === id)
      )
    ) {
      throw new Error(
        'Map each capacity to a signing role of the selected template.'
      );
    }
    const requests = roles.map((role) => {
      const label = `Role "${role.name ?? role.id}"`;
      const copy = isCopyReceiverRole(role);
      return assinafySigners.requestFromRow({
        label,
        row: {
          email: read(`email_${role.id}`),
          whatsapp: read(`whatsapp_${role.id}`),
          full_name: read(`name_${role.id}`),
          government_id: read(`cpf_${role.id}`),
          embedded: copy ? undefined : roleValues[`embedded_${role.id}`],
          verification: copy
            ? undefined
            : roleValues[`verification_${role.id}`],
          sign_as: copy ? undefined : capacities[role.id],
          step: copy ? undefined : roleValues[`step_${role.id}`],
        },
      });
    });
    assinafySigners.validateContacts(requests);
    assinafySigners.validateSigningOrder(
      requests.filter((_, index) => !isCopyReceiverRole(roles[index]))
    );
    const placed = new Set(
      (template.pages ?? []).flatMap((page) =>
        (page.fields ?? []).map((field) => field.role_id)
      )
    );
    const hasPlacedFields = signingRoles.some((role) => placed.has(role.id));
    if (hasPlacedFields && signingRoles.some((role) => !placed.has(role.id))) {
      throw new Error(
        'Place a field for every signing role in the template before sending.'
      );
    }
    const signerFields = requests.map(assinafySigners.assignmentFields);
    assinafySigners.validateAssignmentMethod({
      method: hasPlacedFields ? 'collect' : 'virtual',
      signers: signerFields,
    });
    assinafySigners.validateHiddenSigners({
      hideSigners: propsValue.hide_signers,
      hideSignerCount: propsValue.hide_signer_count,
      verificationMethods: signerFields.map(
        ({ verification_method }) => verification_method
      ),
    });

    const fieldValues = propsValue.editor_fields ?? {};
    const editorFields = Object.keys(fieldValues)
      .filter((key) => key.startsWith('field_'))
      .map((key) => ({
        field_id: key.slice('field_'.length),
        value:
          fieldValues[key] === true
            ? true
            : assinafyValues.readText({ record: fieldValues, key }),
      }))
      .filter((field) => field.value !== undefined);
    const expiresAt = assinafyValues.toIsoDate({
      value: propsValue.expires_at,
      label: 'Deadline',
    });
    const requiredFields = templateEditorFields(template);
    for (const field of editorFields) {
      if (
        !requiredFields.some((required) => required.field_id === field.field_id)
      ) {
        throw new Error(
          `${field.field_id} is not an editor field of this template. Refresh the template fields and map them again.`
        );
      }
    }
    for (const field of requiredFields) {
      if (!editorFields.some((given) => given.field_id === field.field_id)) {
        throw new Error(
          `${field.label || field.field_id} is required. Fill in every template editor field before sending.`
        );
      }
    }

    const resolved = await assinafySigners.resolveAll({ client, requests });
    const document = await client.request<ApiDocument>({
      method: HttpMethod.POST,
      idempotencyKey,
      path: await client.accountPath(
        `/templates/${encodedTemplateId}/documents`
      ),
      body: assinafyValues.compact({
        signers: resolved.map(({ signer }, index) => ({
          role_id: roles[index].id,
          id: signer.id,
          ...signerFields[index],
        })),
        editor_fields: editorFields,
        name: propsValue.document_name?.trim(),
        team_id: teamId,
        max_total_credits: propsValue.max_total_credits,
        require_signature_image: signatureImage,
        hide_signers: propsValue.hide_signers,
        hide_signer_count: propsValue.hide_signer_count,
        message: propsValue.message?.trim(),
        expires_at: expiresAt,
        tags,
      }),
    });
    return assinafyFormat.document(document);
  },
});

type TemplateRole = NonNullable<ApiTemplate['roles']>[number];
