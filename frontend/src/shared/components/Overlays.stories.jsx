import { useState } from 'react';
import { LogOut, User } from 'lucide-react';
import { Modal } from './Modal';
import { Menu, MenuItem, MenuLabel } from './Menu';
import { Tooltip } from './Tooltip';
import { Button } from './Button';
import { ThemeToggle } from '../theme/ThemeToggle';

export const Dialog = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Send feedback">
        <p className="text-sm text-slate-600">
          Tab stays inside, Escape closes, focus returns to the button.
        </p>
        <div className="mt-4 flex justify-end">
          <Button onClick={() => setOpen(false)}>Done</Button>
        </div>
      </Modal>
    </>
  );
};

export const MenuExample = () => (
  <Menu trigger={<Button variant="secondary">Account menu</Button>}>
    <MenuLabel>
      <p className="text-sm font-medium">Priya Rao</p>
      <p className="text-xs text-slate-500">priya@example.com</p>
    </MenuLabel>
    <MenuItem>
      <User size={15} aria-hidden="true" />
      Profile
    </MenuItem>
    <MenuItem tone="danger">
      <LogOut size={15} aria-hidden="true" />
      Log out
    </MenuItem>
  </Menu>
);

export const TooltipExample = () => (
  <Tooltip label="Shown on hover and on keyboard focus">
    <Button variant="secondary">Hover or focus me</Button>
  </Tooltip>
);

export const ThemeSwitch = () => <ThemeToggle />;
