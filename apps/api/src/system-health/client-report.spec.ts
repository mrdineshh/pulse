import { ValidationPipe } from '@nestjs/common';
import { ClientReportDto } from './system-health.controller';

/** The same strict check every request goes through (see main.ts). */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

describe('a problem reported by a browser', () => {
  it('is kept even when its texts are very long (page crashes used to be refused and lost)', async () => {
    const long = 'x'.repeat(20_000);
    const out = await pipe.transform({ events: [{ kind: 'render', message: long, stack: long, component_stack: long, page: long, route: long }] }, { type: 'body', metatype: ClientReportDto });
    expect(out.events[0].component_stack).toHaveLength(3000);
    expect(out.events[0].message).toHaveLength(1000);
    expect(out.events[0].page).toHaveLength(300);
  });
  it('still refuses things it does not know', async () => {
    await expect(pipe.transform({ events: [{ kind: 'something', message: 'x' }] }, { type: 'body', metatype: ClientReportDto })).rejects.toBeDefined();
  });
});
