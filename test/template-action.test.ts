import { HttpMethod } from '@activepieces/pieces-common';
import { createDocumentFromTemplate } from '../src/lib/actions/create-document-from-template';
import { assinafyFormat } from '../src/lib/common/format';
import {
  PRODUCTION,
  apiDocument,
  apiKeyAuth,
  oauthAuth,
  apiSigner,
  apiTemplate,
  context,
  replyData,
  sentRequests,
} from './helpers';

const { signers, editor_fields: editorFields } =
  createDocumentFromTemplate.props;
const ctx = {} as never;
const otherTemplates = (from: number) =>
  Array.from({ length: 50 }, (_, index) => ({ id: `other_${from + index}` }));
const twoRoleTemplate = {
  ...apiTemplate,
  roles: [
    { id: 'role_a', name: 'Buyer', assignment_type: 'Signer' },
    { id: 'role_b', name: 'Seller', assignment_type: 'Signer' },
  ],
};

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 8, 1));
});
afterEach(() => vi.restoreAllMocks());

describe('Create Document from Template form', () => {
  test('offers capacities only for signing roles', async () => {
    const { sign_as } = createDocumentFromTemplate.props;
    replyData([
      {
        ...apiTemplate,
        roles: [
          ...apiTemplate.roles,
          { id: 'copy', assignment_type: 'CopyReceiver' },
          { id: 'other' },
        ],
      },
    ]);
    const options = await sign_as.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(Object.keys(options)).toEqual(['role_client', 'other']);
    expect(options['role_client'].displayName).toBe('Client');
    expect(options['other'].displayName).toBe('other');
    expect(
      await sign_as.props({ auth: undefined, template: undefined }, ctx)
    ).toEqual({});
  });

  test('shows contact, CPF, verification and order inputs for each non-editor role', async () => {
    replyData([apiTemplate]);
    const props = await signers.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(Object.keys(props)).toEqual([
      'embedded_role_client',
      'email_role_client',
      'whatsapp_role_client',
      'name_role_client',
      'cpf_role_client',
      'verification_role_client',
      'step_role_client',
    ]);
    expect(props['email_role_client'].displayName).toBe('Client: Email');
    expect(props['step_role_client'].displayName).toBe('Client: Signing Order');
    expect(sentRequests()[0]).toMatchObject({
      url: `${PRODUCTION}/accounts/acc_1/templates`,
      queryParams: { page: '1', 'per-page': '50' },
    });
  });

  test('shows one input per editor field', async () => {
    replyData([apiTemplate]);
    const props = await editorFields.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(Object.keys(props)).toEqual(['field_fld_company']);
    expect(props['field_fld_company'].displayName).toBe('Company name');
    expect(props['field_fld_company'].required).toBe(true);
  });

  test('labels unnamed fields and roles sensibly', async () => {
    const unnamed = {
      ...apiTemplate,
      roles: [{ id: 'role_x' }, { id: 'role_e', assignment_type: 'editor' }],
      pages: [{ fields: [{ field_id: 'f1', role_id: 'role_e' }] }, {}],
    };
    replyData([unnamed]);
    const roleProps = await signers.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(roleProps['email_role_x'].displayName).toBe('role_x: Email');
    replyData([unnamed]);
    const fieldProps = await editorFields.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(fieldProps['field_f1'].displayName).toBe('Field');
  });

  test('pages through templates until it finds the chosen one', async () => {
    replyData(otherTemplates(0));
    replyData([apiTemplate]);
    const props = await signers.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(Object.keys(props)).toHaveLength(7);
    expect(sentRequests()[1].queryParams).toEqual({
      page: '2',
      'per-page': '50',
    });
  });

  test('continues past 500 templates to load the selected one', async () => {
    for (let i = 0; i < 10; i++) {
      replyData(otherTemplates(i * 50));
    }
    replyData([apiTemplate]);
    const props = await signers.props(
      { auth: apiKeyAuth as never, template: 'tpl_1' },
      ctx
    );
    expect(Object.keys(props)).toHaveLength(7);
    expect(sentRequests()).toHaveLength(11);
  });

  test('stays empty until a connection and template are chosen', async () => {
    await expect(
      signers.props({ auth: undefined, template: 'tpl_1' }, ctx)
    ).resolves.toEqual({});
    await expect(
      signers.props({ auth: apiKeyAuth as never, template: '' }, ctx)
    ).resolves.toEqual({});
    await expect(
      editorFields.props(
        { auth: apiKeyAuth as never, template: undefined },
        ctx
      )
    ).resolves.toEqual({});
    expect(sentRequests()).toHaveLength(0);
  });
});

describe('Create Document from Template', () => {
  test('omits an unfilled optional copy receiver role', async () => {
    replyData([
      {
        ...apiTemplate,
        pages: [],
        roles: [
          { id: 'role_a', assignment_type: 'Signer' },
          { id: 'role_copy', assignment_type: 'CopyReceiver' },
        ],
      },
    ]);
    replyData([apiSigner]);
    replyData(apiDocument);
    await createDocumentFromTemplate.run(
      context({
        props: {
          template: 'tpl_1',
          signers: { email_role_a: 'maria@example.com' },
        },
      })
    );
    expect(sentRequests().at(-1)?.body).toEqual({
      signers: [
        {
          role_id: 'role_a',
          id: 'sig_1',
          verification_method: 'Email',
          notification_methods: ['Email'],
        },
      ],
    });
  });

  test.each([undefined, {}, { field_fld_company: '  ' }])(
    'requires every editor field before creating signers (%j)',
    async (editor_fields) => {
      replyData([apiTemplate]);
      replyData([]);
      replyData(apiSigner);
      replyData(apiDocument);
      await expect(
        createDocumentFromTemplate.run(
          context({
            props: {
              template: 'tpl_1',
              signers: {
                email_role_client: 'maria@example.com',
                name_role_client: 'Maria Silva',
              },
              editor_fields,
            },
          })
        )
      ).rejects.toThrow('Company name is required');
      expect(sentRequests()).toHaveLength(1);
    }
  );

  test('sends a checked editor field and hidden signers', async () => {
    replyData([apiTemplate]);
    replyData([apiSigner]);
    replyData(apiDocument);
    await createDocumentFromTemplate.run(
      context({
        props: {
          template: 'tpl_1',
          signers: { email_role_client: apiSigner.email },
          editor_fields: { field_fld_company: true },
          hide_signers: true,
          hide_signer_count: true,
        },
      })
    );
    expect(sentRequests().at(-1)?.body).toMatchObject({
      editor_fields: [{ field_id: 'fld_company', value: true }],
      hide_signers: true,
      hide_signer_count: true,
    });
  });

  test('refuses hidden signers with a digital certificate', async () => {
    replyData([
      {
        ...apiTemplate,
        pages: [{ fields: [apiTemplate.pages[0].fields[0]] }],
      },
    ]);
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: {
              email_role_client: apiSigner.email,
              verification_role_client: 'certificate_email',
            },
            hide_signers: true,
          },
        })
      )
    ).rejects.toThrow('not available with digital certificate signers');
    expect(sentRequests()).toHaveLength(1);
  });

  test('rejects fields outside the editor role before changing signers', async () => {
    replyData([apiTemplate]);
    replyData([]);
    replyData(apiSigner);
    replyData(apiDocument);
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: {
              email_role_client: 'maria@example.com',
              name_role_client: 'Maria Silva',
            },
            editor_fields: {
              field_fld_company: 'Example Ltda',
              field_fld_sign: 'Not an editor value',
            },
          },
        })
      )
    ).rejects.toThrow('fld_sign is not an editor field');
    expect(sentRequests()).toHaveLength(1);
  });

  test.each([
    ['email', 'Email', 'Email'],
    ['whatsapp', 'Whatsapp', 'Whatsapp'],
    ['certificate_email', 'DigitalCertificate', 'Email'],
    ['certificate_whatsapp', 'DigitalCertificate', 'Whatsapp'],
    ['biometric_email', 'IdDocumentFaceMatchBasic', 'Email'],
    ['biometric_whatsapp', 'IdDocumentFaceMatchBasic', 'Whatsapp'],
  ])(
    'sends %s from a field-free template with API key and OAuth',
    async (verification, method, channel) => {
      for (const auth of [apiKeyAuth, oauthAuth]) {
        if (auth === oauthAuth) replyData([{ id: 'acc_1' }]);
        replyData([{ ...apiTemplate, pages: [] }]);
        replyData([
          {
            ...apiSigner,
            government_id: '39053344705',
            whatsapp_phone_number: '+5548999990000',
          },
        ]);
        replyData(apiDocument);
        await createDocumentFromTemplate.run(
          context({
            props: {
              template: 'tpl_1',
              signers: {
                email_role_client: 'maria@example.com',
                whatsapp_role_client: '+5548999990000',
                verification_role_client: verification,
              },
            },
            extra: { auth },
          })
        );
        expect(sentRequests().at(-1)).toMatchObject({
          headers:
            auth === oauthAuth
              ? { Authorization: 'Bearer test-access-token' }
              : { 'X-Api-Key': 'test-api-key' },
          body: {
            signers: [
              {
                role_id: 'role_client',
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

  test.each([
    ['biometric_email', 'Email'],
    ['biometric_whatsapp', 'Whatsapp'],
  ])(
    'sends %s for a template role with a saved CPF',
    async (verification, channel) => {
      replyData([apiTemplate]);
      replyData([
        {
          ...apiSigner,
          government_id: '39053344705',
          whatsapp_phone_number: '+5548999990000',
        },
      ]);
      replyData(apiDocument);
      await createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: {
              email_role_client: 'maria@example.com',
              whatsapp_role_client: '+5548999990000',
              verification_role_client: verification,
            },
            editor_fields: {
              field_fld_company: ' Acme Ltda ',
              field_blank: '',
              ignored: 'x',
            },
          },
        })
      );
      expect(sentRequests().at(-1)?.body).toEqual({
        signers: [
          {
            role_id: 'role_client',
            id: 'sig_1',
            verification_method: 'IdDocumentFaceMatchBasic',
            notification_methods: [channel],
          },
        ],
        editor_fields: [{ field_id: 'fld_company', value: 'Acme Ltda' }],
      });
    }
  );

  test('signing order ignores copy receiver roles', async () => {
    replyData([
      {
        ...apiTemplate,
        roles: [
          { id: 'role_a', assignment_type: 'Signer' },
          { id: 'role_copy', assignment_type: 'CopyReceiver' },
        ],
      },
    ]);
    replyData([apiSigner]);
    replyData([{ ...apiSigner, id: 'sig_copy', email: 'copy@example.com' }]);
    replyData(apiDocument);
    await createDocumentFromTemplate.run(
      context({
        props: {
          template: 'tpl_1',
          signers: {
            email_role_a: 'maria@example.com',
            step_role_a: '1',
            email_role_copy: 'copy@example.com',
          },
        },
      })
    );
    expect(sentRequests().at(-1)?.body).toMatchObject({
      signers: [{ role_id: 'role_a', step: 1 }, { role_id: 'role_copy' }],
    });
  });

  test('resolves a signer per role and sends the template document request', async () => {
    replyData([
      {
        ...apiTemplate,
        pages: [],
      },
    ]);
    replyData([]);
    replyData({ ...apiSigner, id: 'sig_client' });
    replyData(apiDocument);
    const result = await createDocumentFromTemplate.run(
      context({
        props: {
          template: 'tpl_1',
          signers: {
            email_role_client: 'client@example.com',
            name_role_client: 'Client Person',
            whatsapp_role_client: '',
            cpf_role_client: '390.533.447-05',
            verification_role_client: 'certificate_email',
            step_role_client: '1',
          },
          sign_as: { role_client: 'Witness' },
          idempotency_key: 'Key-123',
          require_signature_image: true,
          team_id: ' team_1 ',
          max_total_credits: 1.25,
          document_name: ' NDA - Acme.pdf ',
          message: 'Please sign',
          expires_at: '2026-12-31T18:00:00Z',
          tags: ['Contracts', ' ', 'NDA'],
        },
      })
    );
    expect(result).toEqual(assinafyFormat.document(apiDocument));
    expect(sentRequests()[2].body).toEqual({
      full_name: 'Client Person',
      email: 'client@example.com',
      government_id: '390.533.447-05',
    });
    expect(sentRequests()[3]).toMatchObject({
      method: HttpMethod.POST,
      url: `${PRODUCTION}/accounts/acc_1/templates/tpl_1/documents`,
      headers: { 'Idempotency-Key': 'Key-123', 'X-Api-Key': 'test-api-key' },
      body: {
        signers: [
          {
            role_id: 'role_client',
            sign_as: 'Witness',
            id: 'sig_client',
            verification_method: 'DigitalCertificate',
            notification_methods: ['Email'],
            step: 1,
          },
        ],
        team_id: 'team_1',
        max_total_credits: 1.25,
        require_signature_image: true,
        name: 'NDA - Acme.pdf',
        message: 'Please sign',
        expires_at: '2026-12-31T18:00:00.000Z',
        tags: ['Contracts', 'NDA'],
      },
    });
  });

  test.each([
    [{ team_id: 'other' }, 'team'],
    [{ sign_as: ['Witness'] }, 'capacity'],
    [{ sign_as: { old_role: 'Witness' } }, 'capacity'],
    [{ tags: ['x'.repeat(65)] }, 'tag names'],
    [{ idempotency_key: 'a\nb' }, 'idempotency key'],
    [{ require_signature_image: 'true' }, 'Signature Image'],
    [
      {
        signers: { email_role_client: apiSigner.email },
        hide_signer_count: true,
      },
      'requires Hide Signers',
    ],
    [
      {
        signers: {
          email_role_client: apiSigner.email,
        },
        sign_as: { role_client: 'Invalid' },
      },
      'capacity',
    ],
  ] as const)(
    'rejects invalid template options before signer changes %#',
    async (props, message) => {
      replyData([{ ...apiTemplate, team_id: 'team_1' }]);
      await expect(
        createDocumentFromTemplate.run(
          context({ props: { template: apiTemplate.id, ...props } })
        )
      ).rejects.toThrow(message);
      expect(sentRequests().every(({ method }) => method === 'GET')).toBe(true);
    }
  );

  test('checks every signing role owns a field before resolving contacts for a collect template', async () => {
    replyData([
      {
        ...twoRoleTemplate,
        pages: [{ fields: [{ role_id: 'role_a', field_id: 'f1' }] }],
      },
    ]);
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: {
              email_role_a: 'a@example.com',
              email_role_b: 'b@example.com',
            },
          },
        })
      )
    ).rejects.toThrow('every signing role');
    expect(sentRequests()).toHaveLength(1);
  });

  test('rejects a certificate signer when the template has placed fields', async () => {
    replyData([apiTemplate]);
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: {
              email_role_client: 'maria@example.com',
              verification_role_client: 'certificate_email',
            },
          },
        })
      )
    ).rejects.toMatchObject({
      code: 'DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL',
    });
    expect(sentRequests()).toHaveLength(1);
  });

  test('allows a certificate signer when only editor fields are placed', async () => {
    replyData([
      {
        ...apiTemplate,
        pages: [
          {
            fields: [
              {
                field_id: 'fld_company',
                role_id: 'role_editor',
                label: 'Company name',
              },
            ],
          },
        ],
      },
    ]);
    replyData([{ ...apiSigner, government_id: '39053344705' }]);
    replyData(apiDocument);
    await createDocumentFromTemplate.run(
      context({
        props: {
          template: 'tpl_1',
          signers: {
            email_role_client: 'maria@example.com',
            verification_role_client: 'certificate_email',
          },
          editor_fields: { field_fld_company: 'Example Ltda' },
        },
      })
    );
    expect(sentRequests().at(-1)?.body).toMatchObject({
      signers: [{ verification_method: 'DigitalCertificate' }],
      editor_fields: [{ field_id: 'fld_company', value: 'Example Ltda' }],
    });
  });

  test('defaults each role to email, or WhatsApp when only a number is given', async () => {
    replyData([twoRoleTemplate]);
    replyData([apiSigner]);
    replyData([
      {
        ...apiSigner,
        id: 'sig_w',
        full_name: 'João',
        email: null,
        whatsapp_phone_number: '+5548999990000',
      },
    ]);
    replyData(apiDocument);
    await createDocumentFromTemplate.run(
      context({
        props: {
          template: 'tpl_1',
          signers: {
            email_role_a: 'maria@example.com',
            name_role_b: 'João',
            whatsapp_role_b: '+5548999990000',
          },
          editor_fields: undefined,
        },
      })
    );
    expect(sentRequests()[3].body).toEqual({
      signers: [
        {
          role_id: 'role_a',
          id: 'sig_1',
          verification_method: 'Email',
          notification_methods: ['Email'],
        },
        {
          role_id: 'role_b',
          id: 'sig_w',
          verification_method: 'Whatsapp',
          notification_methods: ['Whatsapp'],
        },
      ],
    });
  });

  test('needs an existing template with signer roles and a contact for each role', async () => {
    replyData([]);
    await expect(
      createDocumentFromTemplate.run(
        context({ props: { template: 'tpl_1', signers: {} } })
      )
    ).rejects.toThrow('The selected template was not found in this workspace.');
    replyData([
      {
        ...apiTemplate,
        roles: [{ id: 'role_editor', assignment_type: 'Editor' }],
      },
    ]);
    await expect(
      createDocumentFromTemplate.run(
        context({ props: { template: 'tpl_1', signers: {} } })
      )
    ).rejects.toThrow('This template has no signer roles.');
    replyData([twoRoleTemplate]);
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: { email_role_a: 'a@example.com' },
          },
        })
      )
    ).rejects.toThrow(
      'Role "Seller": provide an email address or a WhatsApp number.'
    );
    replyData([apiTemplate]);
    await expect(
      createDocumentFromTemplate.run(
        context({ props: { template: 'tpl_1', signers: undefined } })
      )
    ).rejects.toThrow('Role "Client": provide an email address');
  });

  test('validates every role before creating signers', async () => {
    replyData([apiTemplate]);
    replyData([apiTemplate]);
    replyData([apiTemplate]);
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: { name_role_client: 'Someone' },
          },
        })
      )
    ).rejects.toThrow(
      'Role "Client": provide an email address or a WhatsApp number.'
    );
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: {
              email_role_client: 'a@example.com',
              step_role_client: 'first',
            },
          },
        })
      )
    ).rejects.toThrow('Role "Client": signing order must be a whole number');
    await expect(
      createDocumentFromTemplate.run(
        context({
          props: {
            template: 'tpl_1',
            signers: { email_role_client: 'a@example.com' },
            expires_at: 'someday',
          },
        })
      )
    ).rejects.toThrow('Deadline must be a valid date and time');
    expect(sentRequests().map((sent) => sent.method)).toEqual([
      HttpMethod.GET,
      HttpMethod.GET,
      HttpMethod.GET,
    ]);
  });
});
