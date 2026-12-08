import { render, screen } from '@testing-library/react';
import SystemStatus, { statusFor } from './SystemStatus';
import { healthService } from '../../services/healthService';

jest.mock('../../services/healthService', () => ({ healthService: { check: jest.fn() } }));

const services = { database: { status: 'ok' }, redis: { status: 'ok' }, minio: { status: 'ok' } };

beforeEach(() => { jest.clearAllMocks(); });

test('core services decide the state; the AI worker only marks AI results as delayed', () => {
  expect(statusFor({ status: 'ok', services, ai: { worker: 'online' } })).toBe('ok');
  expect(statusFor({ status: 'ok', services, ai: { worker: 'offline' } })).toBe('aiOffline');
  expect(statusFor({ status: 'ok', services, ai: { worker: 'starting' } })).toBe('aiStarting');
  expect(statusFor({ status: 'ok', services, ai: { worker: 'unknown' } })).toBe('ok');
  expect(statusFor({ status: 'error', services, ai: { worker: 'offline' } })).toBe('degraded');
  expect(statusFor({ status: 'ok', services })).toBe('ok');
});

test('a stopped AI worker shows that AI results are delayed instead of operational', async () => {
  healthService.check.mockResolvedValue({ status: 'ok', timestamp: '2026-12-01T12:00:00.000Z', services, ai: { worker: 'offline' } });
  render(<SystemStatus />);
  expect(await screen.findByText('AI results delayed')).toBeInTheDocument();
  expect(screen.queryByText('Services operational')).not.toBeInTheDocument();
  expect(screen.getByText('AI results delayed').closest('[title]')).toHaveAttribute('title', expect.stringContaining('ai worker: offline — The AI worker is not responding.'));
});

test('everything online stays operational', async () => {
  healthService.check.mockResolvedValue({ status: 'ok', timestamp: '2026-12-01T12:00:00.000Z', services, ai: { worker: 'online' } });
  render(<SystemStatus />);
  expect(await screen.findByText('Services operational')).toBeInTheDocument();
});
