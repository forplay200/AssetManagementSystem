import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RenameDialog from './RenameDialog';

test('the file extension is shown beside the name and always kept', async () => {
  const user = userEvent.setup();
  const onSave = jest.fn().mockResolvedValue();
  render(<RenameDialog title="Rename asset" initialName="crate.png" sourceName="crate.png" extension=".png" maxLength={200} onSave={onSave} onClose={jest.fn()} />);
  const field = screen.getByRole('textbox', { name: 'Name' });
  expect(field).toHaveValue('crate');
  expect(screen.getByText('.png')).toBeInTheDocument();
  await user.clear(field);
  await user.type(field, 'LV1_crate.png');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenCalledWith('LV1_crate.png');
});

test('a name without an extension can still be renamed freely', async () => {
  const user = userEvent.setup();
  const onSave = jest.fn().mockResolvedValue();
  render(<RenameDialog title="Rename workspace" initialName="Studio" minLength={2} maxLength={100} onSave={onSave} onClose={jest.fn()} />);
  const field = screen.getByRole('textbox', { name: 'Name' });
  await user.clear(field);
  await user.type(field, 'Studio North');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenCalledWith('Studio North');
});
