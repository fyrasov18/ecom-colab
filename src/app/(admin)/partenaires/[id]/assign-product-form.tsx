"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Loader2, PackagePlus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  assignAllProductsAction,
  assignProduct,
  type ActionState,
} from "../actions";

type ProductOption = { id: string; name: string };

const initialState: ActionState = { ok: false };

export function AssignProductForm({
  partnerId,
  products,
  canEditCommission,
}: {
  partnerId: string;
  products: ProductOption[];
  canEditCommission: boolean;
}) {
  const [state, formAction] = useActionState(assignProduct, initialState);
  const [bulkState, bulkFormAction, bulkPending] = useActionState(
    assignAllProductsAction,
    initialState,
  );

  useEffect(() => {
    if (state.ok && state.message) toast.success(state.message);
    if (!state.ok && state.error) toast.error(state.error);
  }, [state]);

  useEffect(() => {
    if (bulkState.ok && bulkState.message) toast.success(bulkState.message);
    if (!bulkState.ok && bulkState.error) toast.error(bulkState.error);
  }, [bulkState]);

  if (products.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Tous les produits disponibles sont déjà assignés à ce partenaire.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <form
        action={bulkFormAction}
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/30 p-3.5"
      >
        <input type="hidden" name="partnerId" value={partnerId} />
        <div className="text-xs text-muted-foreground">
          Assigner en un clic tous les produits disponibles ({products.length}) avec la règle de commission par défaut.
        </div>
        <Button type="submit" size="sm" disabled={bulkPending}>
          {bulkPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <PackagePlus className="h-4 w-4" />
          )}
          Assigner tous les produits ({products.length})
        </Button>
      </form>

      <form action={formAction} className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
      <input type="hidden" name="partnerId" value={partnerId} />
      <div className="min-w-56 flex-1 space-y-1.5">
        <Label htmlFor="ap-product">Produit</Label>
        <NativeSelect id="ap-product" name="productId">
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ap-ctype">Commission</Label>
        <NativeSelect id="ap-ctype" name="commissionType" defaultValue="" className="w-44">
          <option value="">Règle par défaut</option>
          <option value="PERCENTAGE">Pourcentage (%)</option>
          <option value="FIXED">Fixe (DT)</option>
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ap-cvalue">Valeur</Label>
        <Input id="ap-cvalue" name="commissionValue" type="number" step="0.001" min="0" className="w-32" placeholder="—" />
      </div>
      <Button type="submit" variant="outline">
        <UserPlus className="h-4 w-4" /> Assigner
      </Button>
      {!canEditCommission && (
        <p className="w-full text-xs text-muted-foreground">
          La surcharge de commission nécessite un Super Admin.
        </p>
      )}
      </form>
    </div>
  );
}
