import { HttpMethod } from '@activepieces/pieces-common';
import { getNotificationHistory } from '../src/lib/actions/get-notification-history';
import { getSignerCapacities } from '../src/lib/actions/get-signer-capacities';
import { requestSignatures } from '../src/lib/actions/request-signatures';
import { resendSignatureRequest } from '../src/lib/actions/resend-signature-request';
import { updateSigningDeadline } from '../src/lib/actions/update-signing-deadline';
import { assinafyFormat } from '../src/lib/common/format';
import {
  PRODUCTION,
  apiAssignment,
  apiDocument,
  apiSigner,
  apiKeyAuth,
  oauthAuth,
  context,
  replyData,
  sentRequests,
} from './helpers';

const signersUrl = `${PRODUCTION}/accounts/acc_1/signers`;
const assignmentsUrl = `${PRODUCTION}/documents/doc_1/assignments`;
const readyDocument = {
  ...apiDocument,
  status: 'metadata_ready',
  assignment: null,
};

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 8, 1));
});
afterEach(() => vi.restoreAllMocks());

test.each([apiKeyAuth, oauthAuth])(
  'reads signer capacities and delivery history with $type',
  async (auth) => {
    const ctx = context({ props: { document: 'doc/1' }, extra: { auth } });
    const capacity = [{ signer_id: 's1', sign_as: 'Witness' }];
    const history = [
      {
        signer_id: 's1',
        notification_history: [
          {
            event: 'signature_request',
            status: 'failed',
            error_code: 'AddressNotFound',
            error_message: 'Undeliverable',
            sent_at: null,
            failed_at: '2026-10-10T18:00:00Z',
            delivered_at: null,
            opened_at: null,
          },
        ],
      },
    ];
    replyData(capacity);
    replyData(history);
    await expect(getSignerCapacities.run(ctx)).resolves.toEqual(capacity);
    await expect(getNotificationHistory.run(ctx)).resolves.toEqual(history);
    expect(sentRequests().map(({ method, url }) => [method, url])).toEqual([
      ['GET', `${PRODUCTION}/documents/doc%2F1/signer-capacities`],
      ['GET', `${PRODUCTION}/documents/doc%2F1/notification-history`],
    ]);
  }
);
describe('Request Signatures', () => {
  test.each([apiKeyAuth, oauthAuth])(
    'sends distinct approvers before signing with $type',
    async (auth) => {
      replyData(readyDocument);
      if (auth === oauthAuth) replyData([{ id: 'acc_1' }]);
      replyData([apiSigner]);
      replyData(apiAssignment);
      await requestSignatures.run(
        context({
          extra: { auth },
          props: {
            document: 'doc_1',
            signers: [{ email: apiSigner.email }],
            allow_handoff: true,
            approvers: [
              { id: ' a1 ' },
              { id: 'a2', verification_method: 'Whatsapp' },
            ],
          },
        })
      );
      expect(sentRequests().at(-1)?.body).toMatchObject({
        allow_handoff: true,
        approvers: [
          { id: 'a1', verification_method: 'Email' },
          { id: 'a2', verification_method: 'Whatsapp' },
        ],
      });
    }
  );

  test('retries a sent request by key without changing contacts or checking the old deadline', async () => {
    replyData({
      ...readyDocument,
      status: 'pending_signature',
      assignment: apiAssignment,
    });
    replyData(apiAssignment);
    const result = await requestSignatures.run(
      context({
        props: {
          document: 'doc_1',
          signers: [{ email: 'new@example.com', full_name: 'New Person' }],
          expires_at: '2020-01-01',
          idempotency_key: ' order-1 ',
        },
      })
    );
    expect(sentRequests()).toHaveLength(2);
    expect(sentRequests()[1]).toMatchObject({
      method: 'POST',
      url: `${PRODUCTION}/documents/doc_1/assignments`,
      headers: { 'Idempotency-Key': 'order-1' },
      body: {
        method: 'virtual',
        signers: apiAssignment.signers.map(({ id }) => ({ id })),
      },
    });
    expect(result).toMatchObject({ assignment_id: apiAssignment.id });
  });

  test('reports missing copy recipients again when retrying by key', async () => {
    replyData({
      ...readyDocument,
      status: 'pending_signature',
      assignment: apiAssignment,
    });
    replyData({ ...apiAssignment, copy_receivers: [] });
    await expect(
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: apiSigner.email }],
            copy_receivers: [{ email: 'legal@example.com' }],
            idempotency_key: 'order-1',
          },
        })
      )
    ).rejects.toThrow('did not keep these copy recipients: legal@example.com');
  });

  test('sends the idempotency key and signature image option on a first request', async () => {
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData(apiAssignment);
    await requestSignatures.run(
      context({
        props: {
          document: 'doc_1',
          signers: [{ email: apiSigner.email }],
          idempotency_key: 'order-1',
          require_signature_image: true,
        },
      })
    );
    expect(sentRequests().at(-1)).toMatchObject({
      headers: { 'Idempotency-Key': 'order-1' },
      body: { require_signature_image: true },
    });
  });

  test('hides signers from each other and their number', async () => {
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData(apiAssignment);
    await requestSignatures.run(
      context({
        props: {
          document: 'doc_1',
          signers: [{ email: apiSigner.email }],
          hide_signers: true,
          hide_signer_count: true,
        },
      })
    );
    expect(sentRequests().at(-1)?.body).toMatchObject({
      hide_signers: true,
      hide_signer_count: true,
    });
  });

  test('checks approvers against saved signers before updating missing phone numbers', async () => {
    replyData(readyDocument);
    replyData([apiSigner]);
    await expect(
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: apiSigner.email, whatsapp: '+5548999990000' }],
            approvers: [{ id: apiSigner.id }],
          },
        })
      )
    ).rejects.toThrow(/approver/i);
    expect(sentRequests().map((r) => r.method)).toEqual(['GET', 'GET']);
  });

  test.each([true, false])(
    'resolves a dual-capacity signer once and sends scroll=%s',
    async (scroll) => {
      replyData(readyDocument);
      replyData([apiSigner]);
      replyData(apiAssignment);
      const result = await requestSignatures.run(
        context({
          props: {
            document: ' doc_1 ',
            require_scroll_to_end: scroll,
            signers: [
              {
                email: apiSigner.email,
                sign_as: 'Party',
                second_sign_as: 'Witness',
                embedded: true,
                step: 1,
              },
            ],
          },
        })
      );
      const signer = {
        id: apiSigner.id,
        verification_method: 'Email',
        notification_methods: ['Email'],
        embedded: true,
        step: 1,
      };
      expect(sentRequests()).toHaveLength(3);
      expect(sentRequests()[2].body).toEqual({
        method: 'virtual',
        require_scroll_to_end: scroll,
        signers: [
          { ...signer, sign_as: 'Party' },
          { ...signer, sign_as: 'Witness' },
        ],
      });
      expect(result).toMatchObject({ document_id: 'doc_1', signer_count: 1 });
    }
  );

  test.each([
    { status: 'metadata_ready', assignment: apiAssignment },
    { status: 'pending_signature' },
    { status: 'expired' },
  ])(
    'avoids contact changes on an unavailable document %#',
    async (document) => {
      replyData(document);
      await expect(
        requestSignatures.run(
          context({
            props: { document: 'doc_1', signers: [{ email: apiSigner.email }] },
          })
        )
      ).rejects.toThrow('without a signature request');
      expect(sentRequests().map(({ method }) => method)).toEqual(['GET']);
    }
  );

  test.each([
    { allow_handoff: 'false' },
    { approvers: [{ id: ' ' }] },
    { approvers: [{ id: 'id1' }, { id: ' ID1 ' }] },
    { approvers: [{ id: 'id1', verification_method: 'DigitalCertificate' }] },
    { reminder: 'monthly' },
    { reminder: false },
    { require_scroll_to_end: 'true' },
    { require_signature_image: 'true' },
    { hide_signers: 'true' },
    { hide_signers: true, hide_signer_count: 1 },
    { hide_signer_count: true },
    {
      hide_signers: true,
      signers: [{ email: apiSigner.email, verification: 'certificate_email' }],
    },
    { idempotency_key: 'a\nb' },
    { signers: [{ email: apiSigner.email, verification: ['whatsapp'] }] },
    { signers: [{ email: apiSigner.email, second_sign_as: 'Party' }] },
    {
      signers: [
        { email: apiSigner.email, sign_as: 'Party', second_sign_as: 'Party' },
      ],
    },
    {
      signers: [
        { email: apiSigner.email, sign_as: 'Party', second_sign_as: 'unknown' },
      ],
    },
    { max_total_credits: -1 },
    { max_total_credits: Infinity },
    { signers: [{ email: apiSigner.email, sign_as: 'Unknown' }] },
    { signers: [{ email: apiSigner.email, sign_as: ['Witness', 'Party'] }] },
  ])(
    'rejects invalid signing options before contact changes %#',
    async (options) => {
      await expect(
        requestSignatures.run(
          context({
            props: {
              document: 'doc_1',
              signers: [{ email: apiSigner.email }],
              ...options,
            },
          })
        )
      ).rejects.toThrow(
        /Hide Signer|reminders|Credits|capacity|Scrolling|Signature Image|idempotency|verification|approver|handoff/i
      );
      expect(sentRequests()).toEqual([]);
    }
  );
  test.each([
    ['email', 'Email', 'Email'],
    ['whatsapp', 'Whatsapp', 'Whatsapp'],
    ['certificate_email', 'DigitalCertificate', 'Email'],
    ['certificate_whatsapp', 'DigitalCertificate', 'Whatsapp'],
    ['biometric_email', 'IdDocumentFaceMatchBasic', 'Email'],
    ['biometric_whatsapp', 'IdDocumentFaceMatchBasic', 'Whatsapp'],
  ])(
    'sends %s with its one compatible notification for API key and OAuth connections',
    async (verification, method, channel) => {
      for (const auth of [apiKeyAuth, oauthAuth]) {
        replyData(readyDocument);
        if (auth === oauthAuth) replyData([{ id: 'acc_1' }]);
        replyData([
          {
            ...apiSigner,
            whatsapp_phone_number: '+5548999990000',
            government_id: '39053344705',
          },
        ]);
        replyData(apiAssignment);
        await requestSignatures.run(
          context({
            props: {
              document: 'doc_1',
              signers: [
                {
                  email: 'maria@example.com',
                  whatsapp: '+5548999990000',
                  verification,
                },
              ],
            },
            extra: { auth },
          })
        );
        expect(sentRequests().at(-1)).toMatchObject({
          method: HttpMethod.POST,
          headers:
            auth === oauthAuth
              ? { Authorization: 'Bearer test-access-token' }
              : { 'X-Api-Key': 'test-api-key' },
          body: {
            method: 'virtual',
            signers: [
              {
                id: 'sig_1',
                verification_method: method,
                notification_methods: [channel],
              },
            ],
          },
        });
      }
    }
  );

  afterEach(() => {
    vi.useRealTimers();
  });

  test('resolves signers by contact details and creates a virtual assignment', async () => {
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData([]);
    replyData([]);
    replyData({
      ...apiSigner,
      id: 'sig_2',
      full_name: 'João Souza',
      email: null,
      whatsapp_phone_number: '+5548999990000',
    });
    replyData({
      ...apiSigner,
      id: 'sig_3',
      full_name: 'Legal',
      email: 'legal@example.com',
    });
    replyData({ ...apiAssignment, copy_receivers: [{ id: 'sig_3' }] });

    const result = await requestSignatures.run(
      context({
        props: {
          document: 'doc_1',
          signers: [
            { email: 'maria@example.com', step: 1, sign_as: 'Witness' },
            { full_name: 'João Souza', whatsapp: '+5548999990000', step: '2' },
          ],
          message: ' Please sign ',
          reminder: 'weekly',
          max_total_credits: 0,
          expires_at: '2026-12-31T18:00:00.000Z',
          copy_receivers: [{ full_name: 'Legal', email: 'legal@example.com' }],
        },
      })
    );

    expect(result).toEqual(
      assinafyFormat.assignment({
        assignment: apiAssignment,
        documentId: 'doc_1',
      })
    );
    const requests = sentRequests();
    expect(requests[0]).toMatchObject({
      method: HttpMethod.GET,
      url: `${PRODUCTION}/documents/doc_1`,
    });
    expect(requests[2].queryParams).toEqual({
      search: 'João Souza',
      page: '1',
      'per-page': '50',
    });
    expect(requests.slice(1, 4).map((sent) => sent.method)).toEqual([
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.GET,
    ]);
    expect(requests[4]).toMatchObject({
      method: HttpMethod.POST,
      url: signersUrl,
      body: {
        full_name: 'João Souza',
        whatsapp_phone_number: '+5548999990000',
      },
    });
    expect(requests[6]).toEqual(
      expect.objectContaining({
        method: HttpMethod.POST,
        url: assignmentsUrl,
        body: {
          method: 'virtual',
          signers: [
            {
              id: 'sig_1',
              verification_method: 'Email',
              notification_methods: ['Email'],
              step: 1,
              sign_as: 'Witness',
            },
            {
              id: 'sig_2',
              verification_method: 'Whatsapp',
              notification_methods: ['Whatsapp'],
              step: 2,
            },
          ],
          message: 'Please sign',
          expires_at: '2026-12-31T18:00:00.000Z',
          reminder: 'weekly',
          max_total_credits: 0,
          copy_receiver_ids: ['sig_3'],
        },
      })
    );
  });

  test('sends only what was given', async () => {
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData(apiAssignment);
    await requestSignatures.run(
      context({
        props: {
          document: 'doc_1',
          signers: [{ email: 'maria@example.com' }],
          copy_receivers: undefined,
        },
      })
    );
    expect(sentRequests()[2].body).toEqual({
      method: 'virtual',
      signers: [
        {
          id: 'sig_1',
          verification_method: 'Email',
          notification_methods: ['Email'],
        },
      ],
    });
  });

  test('uses the digital certificate method with the CPF', async () => {
    replyData(readyDocument);
    replyData([{ ...apiSigner, government_id: '39053344705' }]);
    replyData(apiAssignment);
    await requestSignatures.run(
      context({
        props: {
          document: 'doc_1',
          signers: [
            {
              email: 'maria@example.com',
              verification: 'certificate_email',
              government_id: '390.533.447-05',
            },
          ],
        },
      })
    );
    expect(sentRequests().map((sent) => sent.method)).toEqual([
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.POST,
    ]);
    expect(sentRequests()[2].body).toMatchObject({
      signers: [
        {
          id: 'sig_1',
          verification_method: 'DigitalCertificate',
          notification_methods: ['Email'],
        },
      ],
    });
  });

  test('requires at least one signer', async () => {
    await expect(
      requestSignatures.run(
        context({ props: { document: 'doc_1', signers: [] } })
      )
    ).rejects.toThrow('Add at least one signer.');
    await expect(
      requestSignatures.run(
        context({ props: { document: 'doc_1', signers: undefined } })
      )
    ).rejects.toThrow('Add at least one signer.');
  });

  test('checks the deadline before looking up or changing any signer', async () => {
    replyData(readyDocument);
    await expect(
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: 'a@example.com' }],
            expires_at: 'soon',
          },
        })
      )
    ).rejects.toThrow('Deadline must be a valid date and time');
    expect(sentRequests().map(({ method }) => method)).toEqual(['GET']);
  });

  test('checks every row before creating or changing any signer', async () => {
    const invalid = [
      {
        signers: [{ email: 'maria@example.com' }, { full_name: 'Nobody' }],
        error: 'Signer 2: provide an email address or a WhatsApp number.',
      },
      {
        signers: [{ email: 'maria@example.com', verification: 'whatsapp' }],
        error: 'so a WhatsApp number is required',
      },
      {
        signers: [
          { email: 'a@example.com', step: 1 },
          { email: 'b@example.com' },
        ],
        error: 'Set the signing order on every signer',
      },
      {
        signers: [
          { email: 'a@example.com', step: 1 },
          { email: 'b@example.com', step: 3 },
        ],
        error: 'no signer has step 2',
      },
      {
        signers: [
          { email: 'a@example.com', verification: 'certificate_email' },
          { email: 'b@example.com' },
        ],
        error: 'a digital certificate signer must be the only signer',
      },
      {
        signers: [{ email: 'a@example.com', government_id: '123' }],
        error: 'is not a valid CPF (11 digits) or CNPJ (14 characters)',
      },
      {
        signers: [{ email: 'a@example.com' }, { email: 'A@example.com' }],
        error: 'Signer 2 repeats the email address',
      },
      {
        signers: [
          { email: 'a@example.com', whatsapp: '+5548999990000' },
          { email: 'b@example.com', whatsapp: '48 99999-0000' },
        ],
        error: 'Signer 2 repeats the WhatsApp number 48 99999-0000.',
      },
      {
        signers: [
          { email: 'a@example.com', whatsapp: '48 99999-0000' },
          { full_name: 'B', whatsapp: '+55 48 99999-0000' },
        ],
        error: 'Signer 2 repeats the WhatsApp number',
      },
      {
        signers: ['{"email":"a@example.com"}'],
        error: 'Signer 1 must be a set of fields',
      },
      {
        signers: [{ email: 'a@example.com' }],
        copy_receivers: [{ full_name: 'No email' }],
        error: 'Copy recipient 1: provide an email address',
      },
      {
        signers: [{ email: 'a@example.com' }],
        copy_receivers: [{ email: 'A@example.com' }],
        error: 'Copy recipient 1 repeats the email address A@example.com.',
      },
    ];
    for (const { error, ...props } of invalid) {
      await expect(
        requestSignatures.run(
          context({ props: { document: 'doc_1', ...props } })
        ),
        error
      ).rejects.toThrow(error);
    }
    expect(sentRequests()).toHaveLength(0);
  });

  test('waits for a fresh upload to be processed before changing any signer', async () => {
    vi.useFakeTimers();
    replyData({ ...apiDocument, status: 'uploading' });
    replyData({ ...apiDocument, status: 'uploaded' });
    replyData({ ...apiDocument, status: 'metadata_processing' });
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData(apiAssignment);
    const running = requestSignatures.run(
      context({
        props: { document: 'doc_1', signers: [{ email: 'maria@example.com' }] },
      })
    );
    await vi.advanceTimersByTimeAsync(6000);
    await expect(running).resolves.toMatchObject({ assignment_id: 'asg_1' });
    expect(sentRequests().map((sent) => sent.method)).toEqual([
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.POST,
    ]);
  });

  test('stops before changing signers when processing failed or takes too long', async () => {
    const run = () =>
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: 'maria@example.com' }],
          },
        })
      );
    replyData({ ...apiDocument, status: 'failed' });
    await expect(run()).rejects.toThrow(
      'Assinafy could not process this document (status: Processing failed). Upload it again.'
    );
    vi.useFakeTimers();
    for (let check = 0; check <= 15; check++) {
      replyData({ ...apiDocument, status: 'uploading' });
    }
    const slow = run().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30000);
    expect(String(await slow)).toContain(
      'Assinafy is still processing this document. Try again in a minute.'
    );
    expect(sentRequests()).toHaveLength(17);
    expect(sentRequests().every((sent) => sent.method === HttpMethod.GET)).toBe(
      true
    );
  });

  test('reports copy recipients that Assinafy did not keep, with the request ID', async () => {
    const run = () =>
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: 'maria@example.com' }],
            copy_receivers: [{ email: 'legal@example.com' }],
          },
        })
      );
    const legal = { ...apiSigner, id: 'sig_3', email: 'legal@example.com' };
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData([legal]);
    replyData({ ...apiAssignment, copy_receivers: [] });
    await expect(run()).rejects.toThrow(
      'The signature request asg_1 was sent, but Assinafy did not keep these copy recipients: legal@example.com. Copy recipients may not be available on your Assinafy plan. Check the request in Assinafy before taking further action.'
    );
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData([legal]);
    replyData({
      ...apiAssignment,
      copy_receivers: [{ id: 'other', email: 'LEGAL@example.com' }],
    });
    await expect(run()).resolves.toMatchObject({ assignment_id: 'asg_1' });
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData([legal]);
    replyData({
      ...apiAssignment,
      copy_receivers: [{ signer: { id: 'sig_3', full_name: 'Legal' } }],
    });
    await expect(run()).resolves.toMatchObject({ assignment_id: 'asg_1' });
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData([legal]);
    replyData({ ...apiAssignment, copy_receivers: ['sig_3'] });
    await expect(run()).resolves.toMatchObject({ assignment_id: 'asg_1' });
  });

  test('does not count a copy recipient name as an ID or email match', async () => {
    replyData(readyDocument);
    replyData([apiSigner]);
    replyData([{ ...apiSigner, id: 'sig_3', email: 'legal@example.com' }]);
    replyData({
      ...apiAssignment,
      copy_receivers: [{ id: 'sig_4', full_name: 'legal@example.com' }],
    });
    await expect(
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: apiSigner.email }],
            copy_receivers: [{ email: 'legal@example.com' }],
          },
        })
      )
    ).rejects.toThrow('did not keep');
  });

  test('checks copy recipients before creating any signer', async () => {
    replyData(readyDocument);
    replyData([]);
    replyData([]);
    await expect(
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [{ email: 'new@example.com', full_name: 'New Person' }],
            copy_receivers: [{ email: 'legal@example.com' }],
          },
        })
      )
    ).rejects.toThrow(
      'Copy recipient 1: no signer with legal@example.com exists yet'
    );
    expect(sentRequests().every((sent) => sent.method === HttpMethod.GET)).toBe(
      true
    );
  });

  test('rejects the same person reached through different contact details', async () => {
    replyData(readyDocument);
    replyData([{ ...apiSigner, whatsapp_phone_number: '+5548999990000' }]);
    replyData([{ ...apiSigner, whatsapp_phone_number: '+5548999990000' }]);
    await expect(
      requestSignatures.run(
        context({
          props: {
            document: 'doc_1',
            signers: [
              { email: 'maria@example.com' },
              { full_name: 'Maria Silva', whatsapp: '+5548999990000' },
            ],
          },
        })
      )
    ).rejects.toThrow('Signer 2 is the same person as Signer 1.');
    expect(
      sentRequests().some((request) => request.url === assignmentsUrl)
    ).toBe(false);
  });
});

describe('Resend Signature Request', () => {
  test('resends to the signer on the document assignment', async () => {
    replyData(apiDocument);
    replyData({ is_sent: true, document_id: 'doc_1', signer_id: 'sig_1' });
    await expect(
      resendSignatureRequest.run(
        context({ props: { document: 'doc_1', signer: 'sig_1' } })
      )
    ).resolves.toEqual({
      sent: true,
      document_id: 'doc_1',
      assignment_id: 'asg_1',
      signer_id: 'sig_1',
    });
    expect(sentRequests()[1]).toMatchObject({
      method: HttpMethod.PUT,
      url: `${PRODUCTION}/documents/doc_1/assignments/asg_1/signers/sig_1/resend`,
    });
  });

  test('reports an unknown send result as null', async () => {
    replyData(apiDocument);
    replyData({});
    await expect(
      resendSignatureRequest.run(
        context({ props: { document: 'doc_1', signer: 'sig_1' } })
      )
    ).resolves.toMatchObject({
      sent: null,
    });
  });

  test('explains when the document was never sent', async () => {
    replyData({ ...apiDocument, assignment: null });
    await expect(
      resendSignatureRequest.run(
        context({ props: { document: 'doc_1', signer: 'sig_1' } })
      )
    ).rejects.toThrow('This document has no signature request yet.');
  });
});

describe('Update Signing Deadline', () => {
  test('resets the assignment expiration', async () => {
    replyData(apiDocument);
    replyData({ ...apiAssignment, expires_at: '2026-12-31T21:00:00Z' });
    const result = await updateSigningDeadline.run(
      context({
        props: { document: 'doc_1', expires_at: '2026-12-31T18:00:00-03:00' },
      })
    );
    expect(result).toMatchObject({ expires_at: '2026-12-31T21:00:00Z' });
    expect(sentRequests()[1]).toMatchObject({
      method: HttpMethod.PUT,
      url: `${PRODUCTION}/documents/doc_1/assignments/asg_1/reset-expiration`,
      body: { expires_at: '2026-12-31T21:00:00.000Z' },
    });
  });

  test('removes the assignment expiration when the deadline is empty', async () => {
    replyData(apiDocument);
    replyData({ ...apiAssignment, expires_at: null });
    const result = await updateSigningDeadline.run(
      context({ props: { document: 'doc_1', expires_at: '' } })
    );
    expect(result).toMatchObject({ expires_at: null });
    expect(sentRequests()[1]).toMatchObject({
      method: HttpMethod.PUT,
      url: `${PRODUCTION}/documents/doc_1/assignments/asg_1/reset-expiration`,
      body: { expires_at: null },
    });
  });

  test('validates the date before calling the API', async () => {
    await expect(
      updateSigningDeadline.run(
        context({ props: { document: 'doc_1', expires_at: 'next week' } })
      )
    ).rejects.toThrow('New Deadline must be a valid date and time');
    expect(sentRequests()).toHaveLength(0);
  });

  test('explains when the document was never sent', async () => {
    replyData({ ...apiDocument, assignment: undefined });
    await expect(
      updateSigningDeadline.run(
        context({
          props: { document: 'doc_1', expires_at: '2026-12-31T18:00:00Z' },
        })
      )
    ).rejects.toThrow('This document has no signature request yet.');
  });
});
