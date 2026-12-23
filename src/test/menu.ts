import { fireEvent, screen, within } from '@testing-library/react';

/** Ανοίγει το «⋯» μιας γραμμής και πατά μία από τις ενέργειές του (αγγλικά κείμενα). */
export async function chooseAction(name: string, action: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  const menu = await screen.findByRole('dialog', { name });
  fireEvent.click(within(menu).getByRole('button', { name: action }));
}
