import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SystemHealthPage from './SystemHealthPage';
import { systemHealthService } from '../services/systemHealthService';

jest.mock('../services/systemHealthService', () => ({ systemHealthService: { get: jest.fn() } }));

const okServices = { database: { status: 'ok' }, redis: { status: 'ok' }, storage: { status: 'ok' }, aiService: { status: 'ok', latencyMs: 12 } };
const thresholds = { heartbeatStaleSeconds: 60, queueWaitWarningSeconds: 600, jobRunningWarningSeconds: 900 };
const healthy = {
  checkedAt: '2026-12-01T12:00:00.000Z', thresholds, services: okServices,
  aiWorker: { status: 'idle', online: 1, workers: [{ id: 'w1', state: 'idle', online: true, job: null }], lastHeartbeatAt: '2026-12-01T11:59:55.000Z', heartbeatAgeSeconds: 5 },
  queue: { status: 'ok', waiting: 0, oldestQueuedAt: null, oldestWaitSeconds: null },
  summary: { level: 'ok', issues: [] },
};
const outage = {
  ...healthy,
  aiWorker: { status: 'offline', online: 0, workers: [{ id: 'w1', state: 'idle', online: false, job: null }], lastHeartbeatAt: '2026-12-01T02:00:00.000Z', heartbeatAgeSeconds: 36000 },
  queue: { status: 'ok', waiting: 12, oldestQueuedAt: '2026-12-01T11:22:00.000Z', oldestWaitSeconds: 2280 },
  summary: { level: 'critical', issues: [{ level: 'critical', code: 'WORKER_OFFLINE' }, { level: 'warning', code: 'QUEUE_WAITING_LONG', waitSeconds: 2280 }] },
};

beforeEach(() => { jest.clearAllMocks(); });

test('a stopped worker is reported with the waiting jobs and why uploads are stuck', async () => {
  systemHealthService.get.mockResolvedValue(outage);
  render(<SystemHealthPage />);
  expect(await screen.findByRole('heading', { name: 'Action needed' })).toBeInTheDocument();
  expect(screen.getByText('12 jobs waiting, oldest 38 min · AI worker: heartbeat expired 10 h ago')).toBeInTheDocument();
  expect(screen.getByText(/heartbeat expired 10 h ago\. Uploads will stay at “Generating AI results…”/)).toBeInTheDocument();
  expect(screen.getByText('Offline')).toBeInTheDocument();
  expect(screen.getByText('12 waiting')).toBeInTheDocument();
});

test('a healthy system shows the idle worker, an empty queue and responding services', async () => {
  systemHealthService.get.mockResolvedValue(healthy);
  render(<SystemHealthPage />);
  expect(await screen.findByRole('heading', { name: 'Everything is working' })).toBeInTheDocument();
  expect(screen.getByText('No jobs waiting · AI worker: online, waiting for jobs')).toBeInTheDocument();
  expect(screen.getByText('All responding')).toBeInTheDocument();
  expect(screen.getByText('Waiting for jobs')).toBeInTheDocument();
});

test('refresh asks the server again', async () => {
  systemHealthService.get.mockResolvedValue(healthy);
  const user = userEvent.setup();
  render(<SystemHealthPage />);
  await screen.findByRole('heading', { name: 'Everything is working' });
  await user.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(systemHealthService.get).toHaveBeenCalledTimes(2));
});

test('a failed check keeps the last result and offers a retry', async () => {
  systemHealthService.get.mockResolvedValueOnce(healthy).mockRejectedValueOnce({ response: { data: { message: 'Server error' } } });
  const user = userEvent.setup();
  render(<SystemHealthPage />);
  await screen.findByRole('heading', { name: 'Everything is working' });
  await user.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Server error Showing the last successful check.');
  expect(screen.getByRole('heading', { name: 'Everything is working' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});
