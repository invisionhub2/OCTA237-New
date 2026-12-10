import './dom-env.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  Drawer,
  Field,
  Input,
  Modal,
  SkeletonRows,
} from '../design-system/primitives.tsx';
import { assertNoAxeViolations } from './test-helpers.ts';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('Design System & Accessible Primitives', () => {
  it('supports Button loading state with aria-busy and disabled semantics', async () => {
    const user = userEvent.setup();
    let clicked = 0;
    const { container } = render(
      <Button loading onClick={() => (clicked += 1)}>
        Submitting
      </Button>,
    );

    const btn = screen.getByRole('button', { name: 'Submitting' });
    assert.equal(btn.getAttribute('aria-busy'), 'true');
    assert.equal((btn as HTMLButtonElement).disabled, true);
    await user.click(btn);
    assert.equal(clicked, 0);
    await assertNoAxeViolations(container);
  });

  it('links Field labels, hints, and error alerts via aria-describedby and aria-invalid', async () => {
    const { container } = render(
      <Field
        label="Topic code"
        htmlFor="topic-code"
        hint="Uppercase alphanumeric identifier"
        error="Topic code is required"
        required
      >
        <Input id="topic-code" value="" onChange={() => {}} />
      </Field>,
    );

    const input = screen.getByLabelText(/^Topic code/);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    assert.ok(describedBy.includes('topic-code-error'));
    assert.ok(describedBy.includes('topic-code-hint'));
    assert.equal(screen.getByRole('alert').textContent, 'Topic code is required');
    await assertNoAxeViolations(container);
  });

  it('traps focus, places initial focus, locks scroll, handles Escape, and restores trigger focus in Modal', async () => {
    const user = userEvent.setup();

    function ModalHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <Button onClick={() => setOpen(true)}>Open modal</Button>
          <Modal
            open={open}
            title="Edit subject"
            description="Update subject metadata safely."
            onClose={() => setOpen(false)}
          >
            <div className="space-y-3">
              <Field label="Subject name" htmlFor="modal-subj">
                <Input id="modal-subj" defaultValue="Physics" />
              </Field>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Save changes
              </Button>
            </div>
          </Modal>
        </div>
      );
    }

    const { container } = render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Open modal' });
    trigger.focus();
    await user.click(trigger);

    const dialog = screen.getByRole('dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.ok(dialog.getAttribute('aria-labelledby'));
    assert.ok(dialog.getAttribute('aria-describedby'));
    assert.equal(document.body.style.overflow, 'hidden');

    // Initial focus moves to first non-close interactive control (the input)
    const input = screen.getByLabelText('Subject name');
    assert.equal(document.activeElement, input);

    // Tab forward through modal controls and verify focus wraps inside dialog
    await user.tab();
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Save changes' }));
    await user.tab();
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Close dialog' }));
    await user.tab();
    assert.equal(document.activeElement, input);

    // Shift+Tab wraps backwards
    await user.tab({ shift: true });
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Close dialog' }));

    await assertNoAxeViolations(container);

    // Escape closes dialog and restores focus to trigger + clears scroll lock
    await user.keyboard('{Escape}');
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(document.body.style.overflow, '');
    assert.equal(document.activeElement, trigger);
  });

  it('handles nested stacked Modals cleanly (Escape closes topmost only and preserves scroll lock)', async () => {
    const user = userEvent.setup();

    function NestedModalsHarness() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(true);
      return (
        <div>
          <Modal open={outer} title="Outer modal" onClose={() => setOuter(false)}>
            <Button onClick={() => setInner(true)}>Open inner</Button>
            <Modal open={inner} title="Inner modal" onClose={() => setInner(false)}>
              <Button onClick={() => setInner(false)}>Done inner</Button>
            </Modal>
          </Modal>
        </div>
      );
    }

    render(<NestedModalsHarness />);
    assert.equal(screen.getAllByRole('dialog').length, 2);
    assert.equal(document.body.style.overflow, 'hidden');

    await user.keyboard('{Escape}');
    assert.equal(screen.getAllByRole('dialog').length, 1);
    assert.ok(screen.getByText('Outer modal'));
    assert.equal(document.body.style.overflow, 'hidden');

    await user.keyboard('{Escape}');
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(document.body.style.overflow, '');
  });

  it('supports accessible Drawer and ConfirmDialog interactions with zero axe violations', async () => {
    const user = userEvent.setup();
    let confirmed = false;

    function DrawerAndConfirmHarness() {
      const [drawerOpen, setDrawerOpen] = useState(false);
      const [confirmOpen, setConfirmOpen] = useState(false);
      return (
        <div>
          <Button onClick={() => setDrawerOpen(true)}>Open drawer</Button>
          <Drawer open={drawerOpen} title="Navigator" onClose={() => setDrawerOpen(false)}>
            <div className="p-4">
              <Button onClick={() => setConfirmOpen(true)}>Trigger confirm</Button>
            </div>
          </Drawer>
          <ConfirmDialog
            open={confirmOpen}
            title="Confirm action"
            description="Proceed with confirmation?"
            confirmLabel="Proceed"
            onConfirm={() => {
              confirmed = true;
              setConfirmOpen(false);
            }}
            onClose={() => setConfirmOpen(false)}
          />
          <SkeletonRows rows={2} columns={2} label="Loading sample rows" />
        </div>
      );
    }

    const { container } = render(<DrawerAndConfirmHarness />);
    const openDrawerBtn = screen.getByRole('button', { name: 'Open drawer' });
    await user.click(openDrawerBtn);
    assert.ok(screen.getByRole('dialog'));

    await user.click(screen.getByRole('button', { name: 'Trigger confirm' }));
    const alertDialog = screen.getByRole('alertdialog');
    assert.ok(alertDialog);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Cancel' }));
    await assertNoAxeViolations(container);

    await user.click(screen.getByRole('button', { name: 'Proceed' }));
    assert.equal(confirmed, true);
  });
});
