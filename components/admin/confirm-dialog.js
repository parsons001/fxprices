"use client";

import { Dialog } from "@base-ui/react/dialog";
import { LoaderCircle } from "lucide-react";
import { Button } from "../ui/button.js";

export default function ConfirmDialog({
  open,
  onOpenChange,
  title = "Confirm deletion",
  description,
  onConfirm,
  confirmLabel = "Delete",
  pendingLabel = "Deleting…",
  destructive = true,
  pending = false,
  error,
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-black/50 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0" />
        <Dialog.Viewport className="fixed inset-0 z-[60] grid place-items-center p-4">
          <Dialog.Popup className="w-full max-w-sm rounded-lg border bg-background p-5 text-foreground shadow-xl outline-none data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:scale-95 data-[ending-style]:opacity-0">
            <Dialog.Title className="font-semibold">{title}</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-muted-foreground">
              {description}
            </Dialog.Description>
            {error && (
              <p role="alert" className="mt-3 text-sm text-red-800">
                {error}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Dialog.Close
                disabled={pending}
                render={
                  <Button type="button" variant="outline" disabled={pending}>
                    Cancel
                  </Button>
                }
              />
              <Button
                type="button"
                variant={destructive ? "destructive" : "default"}
                disabled={pending}
                aria-busy={pending}
                className={
                  destructive
                    ? "bg-red-600 text-white hover:bg-red-700 hover:text-white"
                    : undefined
                }
                onClick={onConfirm}
              >
                {pending && (
                  <LoaderCircle
                    className="mr-2 size-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                {pending ? pendingLabel : confirmLabel}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
