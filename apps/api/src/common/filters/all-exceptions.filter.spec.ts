import { Prisma } from '@prisma/client';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter: every database connection slot taken', () => {
  it('answers 503 with a retry hint instead of an unexplained 500', () => {
    const json = jest.fn();
    const response = { setHeader: jest.fn(), status: jest.fn().mockReturnValue({ json }) };
    const host: any = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ method: 'GET', originalUrl: '/x', headers: {} }) }) };
    new AllExceptionsFilter().catch(new Prisma.PrismaClientKnownRequestError('Too many database connections opened', { code: 'P2037', clientVersion: 'test' }), host);
    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '5');
  });
});
