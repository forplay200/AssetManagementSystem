import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TextAssetPreview, { parseTable } from './TextAssetPreview';
import { assetType } from '../../utils/formatters';

test('category follows the original extension even when the MIME and display name disagree', () => {
  expect(assetType({ originalname: 'note.TXT', mimetype: 'text/plain', displayName: 'Note.gd' })).toBe('Documents');
  expect(assetType({ originalname: 'level.YML', mimetype: 'application/octet-stream' })).toBe('Data & Configuration');
  expect(assetType({ originalname: 'level.GD', mimetype: 'text/plain' })).toBe('Scripts');
});

test('CSV preserves quoted records, formula literals and duplicate headings, and can show the first row as data', async () => {
  const user = userEvent.setup();
  const text = 'id,id,\r\n1,"Welcome, ""pilot""\r\n欢迎！",=2+2\r\n2,later\r\n';
  render(<TextAssetPreview format="csv" text={text} />);
  expect(screen.getAllByRole('columnheader', { name: 'id' })).toHaveLength(2);
  expect(screen.getByText(/different numbers of columns/)).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: '=2+2' })).toBeInTheDocument();
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
  await user.click(screen.getByLabelText('First row is header'));
  expect(screen.getByRole('columnheader', { name: 'Column 1' })).toBeInTheDocument();
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
  await user.click(screen.getByRole('button', { name: 'Source' }));
  expect(screen.getByLabelText('Source preview')).toHaveTextContent('"Welcome, ""pilot""');
  await user.click(screen.getByLabelText('Wrap lines'));
  expect(within(screen.getByLabelText('Source preview')).getByText(/.*/, { selector: 'pre' })).toHaveClass('is-wrapped');
});

test('TSV handles quoted tabs; malformed CSV falls back to Source and row/cell limits are explicit', () => {
  expect(parseTable('key\tdialogue\n2\t"tab\tinside"', 'tsv').records[1][1]).toBe('tab\tinside');
  const { rerender, unmount } = render(<TextAssetPreview format="csv" text={'name\n"unclosed'} />);
  expect(screen.getByText(/Invalid quoting near record 2/)).toBeInTheDocument();
  expect(screen.getByLabelText('Source preview')).toBeInTheDocument();
  rerender(<TextAssetPreview format="csv" text={'name\n' + 'x'.repeat(2001) + '\n' + 'row\n'.repeat(205)} />);
  expect(screen.getByText(/first 200 data records; first 2,000 characters per cell/)).toBeInTheDocument();
  unmount();
});

test('Markdown renders safe elements without loading images or rendering embedded HTML', async () => {
  const text = '# Field guide\n\n- A list\n\n| Item | Purpose |\n|---|---|\n| Beacon | Navigation |\n\n```js\nalert(1)\n```\n\n[reference](https://example.com/path) [unsafe](javascript:alert(1))\n\n![remote](https://example.com/pixel.png) ![local](./secret.png)\n\n<iframe src="https://example.com/embed"></iframe>';
  render(<TextAssetPreview format="md" text={text} />);
  expect(screen.getByRole('heading', { name: 'Field guide' })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: 'Beacon' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'reference' })).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.queryByRole('link', { name: 'unsafe' })).not.toBeInTheDocument();
  expect(screen.getByText('[Image: remote]')).toBeInTheDocument();
  // Include script elements, which Testing Library normally ignores.
  expect(screen.queryAllByText(/.*/, { selector: 'img, iframe, script', ignore: false })).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Source' }));
  expect(screen.getByLabelText('Source preview')).toHaveTextContent('<iframe src=');
});

test('GDScript source has line numbers and syntax highlighting without executing code', () => {
  render(<TextAssetPreview format="gd" text={'# Navigation\nfunc repair_beacon():\n\tpass'} />);
  const preview = screen.getByLabelText('Source preview');
  expect(preview).toHaveTextContent('repair_beacon');
  expect(within(preview).getByText('# Navigation')).toHaveClass('token', 'comment');
  const numbers = within(preview).getAllByText(/^\d+$/, { selector: '.text-asset-line-number' });
  expect(numbers).toHaveLength(3);
  numbers.forEach((number, index) => expect(number).toHaveTextContent(String(index + 1)));
});
