"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import { Button, buttonVariants } from "../ui/button.js";
import ConfirmDeleteDialog from "./confirm-delete-dialog.js";

export default function ProviderRunActions({ runId, provider, status }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const active = ["queued", "running"].includes(status);

  async function deleteRun() {
    setError("");
    setPending(true);
    try {
      const response = await fetch(
        `/api/admin/provider-jobs/${encodeURIComponent(runId)}`,
        { method: "DELETE", headers: { "Content-Type": "application/json" } },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error || "The provider run could not be deleted.",
        );
      setConfirmOpen(false);
      router.refresh();
    } catch (actionError) {
      setError(actionError.message || "The provider run could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  return (
    <span
      className="inline-flex items-center gap-2"
      onClick={(event) => event.stopPropagation()}
    >
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${provider} run`}
              disabled={pending}
            />
          }
        >
          <Ellipsis className="size-5" aria-hidden="true" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={4} className="z-50">
            <Menu.Popup className="w-60 rounded-lg border bg-card p-2 text-card-foreground shadow-xl outline-none">
              <Menu.Item
                disabled={active}
                className={`${buttonVariants({ variant: "destructive", size: "menu" })} cursor-pointer data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50`}
                onClick={() => {
                  setError("");
                  setConfirmOpen(true);
                }}
              >
                Delete run and quotes
              </Menu.Item>
              {active && (
                <p className="px-2 py-2 text-xs text-muted-foreground">
                  Queued or running runs cannot be deleted.
                </p>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <ConfirmDeleteDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        description={`Delete this ${provider} run and all its saved quotes? This cannot be undone.`}
        onConfirm={deleteRun}
        pending={pending}
        error={error}
      />
    </span>
  );
}
