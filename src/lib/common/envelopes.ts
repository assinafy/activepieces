import { z } from 'zod';
import { assinafyConstants } from './constants';
import { assinafyValues } from './values';

const id = z.string().trim().min(1);
const ids = z
  .array(id)
  .min(1)
  .refine(
    (values) => new Set(values).size === values.length,
    'List each ID only once.'
  );
const document = z.strictObject({
  id,
  method: z.enum(['virtual', 'collect']).optional(),
  signer_ids: ids,
  expires_at: z.union([z.string(), z.number().finite()]).nullable().optional(),
  copy_receiver_ids: z.array(id).optional(),
  entries: z
    .array(
      z.strictObject({
        page_id: id,
        fields: z.array(
          z.strictObject({
            signer_id: id,
            field_id: id,
            field_name: z.string().max(255).nullish(),
            field_required: z.boolean().nullish(),
            display_settings: z.strictObject({
              left: z.number().min(0),
              top: z.number().min(0),
              width: z.number().positive(),
              height: z.number().positive(),
              fontSize: z.number().positive(),
              fontFamily: z.string().optional(),
              backgroundColor: z.string().optional(),
            }),
          })
        ),
      })
    )
    .min(1)
    .optional(),
});
const schema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((value) => !value.includes('<'), 'Use a name without <.'),
  message: z.string().nullable().optional(),
  max_total_credits: z.number().min(0).nullish(),
  allow_handoff: z.boolean().nullish(),
  require_signature_image: z.boolean().nullish(),
  hide_signers: z.boolean().nullish(),
  hide_signer_count: z.boolean().nullish(),
  reminder: z.enum(['daily', 'weekly']).nullable().optional(),
  signers: z
    .array(
      z.strictObject({
        id,
        sign_as: z
          .enum(assinafyConstants.capacityOptions.map(({ value }) => value))
          .nullish(),
        verification_method: z
          .enum([
            'Email',
            'Whatsapp',
            'DigitalCertificate',
            'IdDocumentFaceMatchBasic',
          ])
          .optional(),
        notification_methods: z
          .array(z.enum(['Email', 'Whatsapp']))
          .max(1)
          .optional(),
        embedded: z
          .union([z.boolean(), z.literal(0), z.literal(1)])
          .transform(Boolean)
          .optional(),
      })
    )
    .min(1)
    .max(20),
  documents: z.array(document).min(1).max(20),
});

function parse(input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(
      `Invalid envelope input: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`
    );
  }
  const body = result.data;
  const signers = new Map(body.signers.map((signer) => [signer.id, signer]));
  if (
    signers.size !== body.signers.length ||
    new Set(body.documents.map((doc) => doc.id)).size !== body.documents.length
  ) {
    throw new Error('List each envelope signer and document only once.');
  }
  const fieldCount = body.documents.reduce(
    (total, doc) =>
      total +
      (doc.method === 'collect'
        ? (doc.entries ?? []).flatMap((entry) => entry.fields).length
        : doc.signer_ids.length),
    0
  );
  if (fieldCount > 2000) {
    throw new Error('An envelope can contain at most 2,000 fields.');
  }
  if (
    body.documents.reduce(
      (total, doc) => total + (doc.copy_receiver_ids?.length ?? 0),
      0
    ) > 100
  ) {
    throw new Error('An envelope can contain at most 100 copy recipients.');
  }
  for (const signer of body.signers) {
    const notification = signer.notification_methods?.[0];
    const method = signer.verification_method ?? notification ?? 'Email';
    if (
      notification &&
      ['Email', 'Whatsapp'].includes(method) &&
      notification !== method
    ) {
      throw new Error(
        `Signer ${signer.id}: the notification must match ${method} verification.`
      );
    }
    if (signer.embedded && !['Email', 'Whatsapp'].includes(method)) {
      throw new Error(
        `Signer ${signer.id}: embedded signing requires Email or WhatsApp verification.`
      );
    }
    if (!body.documents.some((doc) => doc.signer_ids.includes(signer.id))) {
      throw new Error(
        `Signer ${signer.id} must sign at least one envelope document.`
      );
    }
  }
  for (const doc of body.documents) {
    for (const signerId of doc.signer_ids) {
      const signer = signers.get(signerId);
      if (!signer)
        throw new Error(
          `Document ${doc.id}: signer ${signerId} is not listed in the envelope.`
        );
      if (
        signer.verification_method === 'DigitalCertificate' &&
        (doc.signer_ids.length !== 1 || (doc.method ?? 'virtual') !== 'virtual')
      ) {
        throw new Error(
          `Document ${doc.id}: a digital certificate signer must sign alone with method virtual.`
        );
      }
    }
    if (doc.method === 'collect') {
      const fields = doc.entries?.flatMap((entry) => entry.fields) ?? [];
      if (
        !fields.length ||
        fields.some((field) => !doc.signer_ids.includes(field.signer_id)) ||
        doc.signer_ids.some(
          (signerId) => !fields.some((field) => field.signer_id === signerId)
        )
      ) {
        throw new Error(
          `Document ${doc.id}: collect fields must belong to exactly its signers, with at least one field per signer.`
        );
      }
    }
    if (doc.expires_at != null) {
      const deadline = assinafyValues.toIsoDate({
        value: doc.expires_at,
        label: `Document ${doc.id} deadline`,
      });
      if (deadline) doc.expires_at = deadline;
      else delete doc.expires_at;
    }
  }
  return body;
}

export const assinafyEnvelopes = { parse };
export type ApiEnvelope = { id: string; name: string; [key: string]: unknown };
