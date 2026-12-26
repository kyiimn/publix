import { describe, expect, it } from 'vitest';
import { HttpError } from '@publix/core';
import { Prisma } from '@publix/cts-db';
import { handleControllerError, throwPrismaAsHttpError } from './db-error.js';

const makePrismaError = (code: string, meta?: Record<string, unknown>): Prisma.PrismaClientKnownRequestError =>
  new Prisma.PrismaClientKnownRequestError(`Prisma error ${code}`, {
    code,
    clientVersion: '6.0.0',
    ...(meta !== undefined && { meta }),
  });

describe('db-error helpers', () => {
  it('maps P2002 meta.target arrays, strings, and non-string values without throwing TypeError', () => {
    expect(() =>
      throwPrismaAsHttpError(makePrismaError('P2002', { target: ['name', 123] }), { name: '프리셋명' }),
    ).toThrowError(expect.objectContaining({ status: 422, code: 'DUPLICATE', message: '이미 존재하는 값입니다: 프리셋명' }));

    expect(() =>
      throwPrismaAsHttpError(makePrismaError('P2002', { target: 'output_info_name_key' }), { output_info_name_key: '출력명' }),
    ).toThrowError(expect.objectContaining({ status: 422, code: 'DUPLICATE', message: '이미 존재하는 값입니다: 출력명' }));

    expect(() =>
      throwPrismaAsHttpError(makePrismaError('P2002', { target: { nested: true } })),
    ).toThrowError(expect.objectContaining({ status: 422, code: 'DUPLICATE', message: '이미 존재하는 값입니다: field' }));

    expect(() =>
      throwPrismaAsHttpError(makePrismaError('P2002')),
    ).toThrowError(expect.objectContaining({ status: 422, code: 'DUPLICATE', message: '이미 존재하는 값입니다: field' }));
  });

  it('maps P2025 to 404 and other Prisma errors to 400, rethrowing non-Prisma errors', () => {
    expect(() => throwPrismaAsHttpError(makePrismaError('P2025'))).toThrowError(
      expect.objectContaining({ status: 404, code: 'NOT_FOUND' }),
    );
    expect(() => throwPrismaAsHttpError(makePrismaError('P2003'))).toThrowError(
      expect.objectContaining({ status: 400, code: 'DB_ERROR' }),
    );
    const plain = new Error('boom');
    expect(() => throwPrismaAsHttpError(plain)).toThrow(plain);
  });

  it('maps errors in handleControllerError safely', () => {
    expect(handleControllerError(new HttpError(403, 'forbidden', 'FORBIDDEN'), 'test')).toEqual({
      status: 403,
      response: { ok: false, message: 'forbidden', code: 'FORBIDDEN' },
    });
    expect(handleControllerError(makePrismaError('P2003'), 'test')).toEqual({
      status: 400,
      response: { ok: false, message: '데이터베이스 오류가 발생했습니다.', code: 'DB_ERROR' },
    });
    expect(handleControllerError(new Error('secret stack'), 'test')).toEqual({
      status: 400,
      response: { ok: false, message: '요청을 처리할 수 없습니다.' },
    });
    expect(handleControllerError('non-error', 'test')).toEqual({
      status: 500,
      response: { ok: false, message: '알 수 없는 오류가 발생했습니다.' },
    });
  });
});
