/**
 * Testes unitários — autoConfirmUser.mjs
 *
 * Cobre:
 *  - Define autoConfirmUser = true no evento
 *  - Define autoVerifyEmail = true no evento
 *  - Retorna o evento completo sem modificar campos não relacionados
 *  - Funciona com evento sem outros campos além de response
 */

import { describe, it, expect } from '@jest/globals';
import { handler } from '../autoConfirmUser.mjs';

describe('autoConfirmUser handler', () => {
  it('define autoConfirmUser como true e devolve o evento', async () => {
    const event = { response: {} };
    const result = await handler(event);
    expect(result.response.autoConfirmUser).toBe(true);
  });

  it('define autoVerifyEmail como true', async () => {
    const event = { response: {} };
    const result = await handler(event);
    expect(result.response.autoVerifyEmail).toBe(true);
  });

  it('devolve o mesmo objeto de evento recebido (mutação in-place)', async () => {
    const event = { response: {}, version: '1', triggerSource: 'PreSignUp_SignUp' };
    const result = await handler(event);
    expect(result).toBe(event);
  });

  it('preserva campos existentes no event.response', async () => {
    const event = { response: { clientMetadata: { origem: 'web' } } };
    const result = await handler(event);
    expect(result.response.clientMetadata).toEqual({ origem: 'web' });
    expect(result.response.autoConfirmUser).toBe(true);
    expect(result.response.autoVerifyEmail).toBe(true);
  });

  it('funciona mesmo quando event.response já tinha autoConfirmUser = false', async () => {
    const event = { response: { autoConfirmUser: false } };
    const result = await handler(event);
    expect(result.response.autoConfirmUser).toBe(true);
  });
});
