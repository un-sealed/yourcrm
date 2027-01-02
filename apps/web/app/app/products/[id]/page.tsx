"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"

const CATALOG_ICON = (
  <>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
  </>
)
const ARCHIVE_ICON = (
  <>
    <rect x="3" y="4" width="18" height="5" rx="1.5" />
    <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
  </>
)
const RESTORE_ICON = <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />

type ProductPrice = {
  id: string
  productId: string
  currency: string
  unitAmount: string | number
}

type ProductDetail = {
  id: string
  workspaceId: string
  sku: string
  name: string
  description: string | null
  ownerId: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
  prices: ProductPrice[]
}

const STATUS_OPTIONS = [
  { value: "true", label: "Active" },
  { value: "false", label: "Inactive" },
]

function formatAmount(value: string | number): string {
  const amount = typeof value === "string" ? Number(value) : value
  return Number.isFinite(amount) ? amount.toFixed(2) : String(value)
}

/** Product detail: hero, tabbed edit/timeline, price list and facts aside, archive/restore. */
export default function ProductDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [product, setProduct] = useState<ProductDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [skuError, setSkuError] = useState<string | null>(null)
  const [deleted, setDeleted] = useState(false)
  const [name, setName] = useState("")
  const [sku, setSku] = useState("")
  const [isActive, setIsActive] = useState("true")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const [priceCurrency, setPriceCurrency] = useState("")
  const [priceAmount, setPriceAmount] = useState("")
  const [priceError, setPriceError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<ProductDetail>(`/api/v1/products/${id}`)
      setProduct(data)
      setDeleted(false)
      setName(data.name)
      setSku(data.sku)
      setIsActive(data.isActive ? "true" : "false")
      setDescription(data.description ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this product.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setSkuError(null)
    try {
      const updated = await apiFetch<ProductDetail>(`/api/v1/products/${id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          sku: sku.trim(),
          isActive: isActive === "true",
          description: description.trim() === "" ? null : description.trim(),
        },
      })
      setProduct({ ...updated, prices: product?.prices ?? updated.prices })
      toast({ title: "Product updated" })
    } catch (err) {
      const taken = fieldErrorOf(err, "sku") ?? null
      setSkuError(taken)
      if (taken !== null) return
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const savePrice = async (e: React.FormEvent) => {
    e.preventDefault()
    const currency = priceCurrency.trim().toUpperCase()
    const amount = Number(priceAmount)
    if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(amount) || amount < 0) {
      setPriceError("Enter a 3-letter currency and a non-negative amount.")
      return
    }
    setPriceError(null)
    try {
      const current = (product?.prices ?? []).map((p) => ({
        currency: p.currency,
        unitAmount: typeof p.unitAmount === "string" ? Number(p.unitAmount) : p.unitAmount,
      }))
      const next = [
        ...current.filter((p) => p.currency !== currency),
        { currency, unitAmount: amount },
      ]
      const updated = await apiFetch<ProductDetail>(`/api/v1/products/${id}`, {
        method: "PATCH",
        body: { prices: next },
      })
      setProduct(updated)
      setPriceCurrency("")
      setPriceAmount("")
      toast({ title: "Price saved" })
    } catch (err) {
      setPriceError(err instanceof ApiError ? err.message : "Could not save the price.")
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/products/${id}`, { method: "DELETE" })
      setDeleted(true)
      setConfirmDelete(false)
      toast({ title: "Product archived", description: "It can be restored from this page." })
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const restore = async () => {
    try {
      const updated = await apiFetch<ProductDetail>(`/api/v1/products/${id}/restore`, {
        method: "POST",
      })
      setProduct(updated)
      setDeleted(false)
      toast({ title: "Product restored" })
    } catch (err) {
      toast({
        title: "Restore failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading product"
      >
        <Skeleton className="h-8 w-32 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[420px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[300px] rounded-card" />
            <Skeleton className="h-[200px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || product === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/products" label="Products" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This product does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/products" label="Products" className="mb-4" />

      <RecordHero
        name={product.name}
        actions={
          deleted ? (
            canUpdate ? (
              <QuickAction label="Restore" icon={RESTORE_ICON} onClick={() => void restore()} />
            ) : null
          ) : (
            <>
              <QuickAction
                label="Catalog"
                icon={CATALOG_ICON}
                tone="plain"
                onClick={() => router.push("/app/products")}
              />
              <span className="ml-auto" />
              {access.can("delete") ? (
                <QuickAction
                  label="Archive"
                  icon={ARCHIVE_ICON}
                  tone="danger"
                  onClick={() => setConfirmDelete(true)}
                />
              ) : null}
            </>
          )
        }
      >
        <RecordHeader
          title={product.name}
          subtitle={<span className="font-mono text-[13px]">{product.sku}</span>}
          status={{
            label: deleted ? "Archived" : product.isActive ? "Active" : "Inactive",
            tone: !deleted && product.isActive ? "success" : "secondary",
          }}
        />
      </RecordHero>

      {deleted ? (
        <Card>
          <EmptyState
            title="This product is archived"
            description="Restore it to keep selling with stable product and price data."
            action={
              canUpdate ? (
                <Button type="button" size="lg" onClick={() => void restore()}>
                  Restore product
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <DetailGrid
          main={
            <Card>
              <Tabs
                value={tab}
                onValueChange={setTab}
                ariaLabel="Product sections"
                items={[
                  {
                    value: "overview",
                    label: "Overview",
                    content: (
                      <form
                        onSubmit={save}
                        aria-label="Edit product"
                        className="flex flex-col gap-4 pt-1"
                      >
                        <fieldset disabled={!canUpdate} className="contents">
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Name" htmlFor="product-name">
                              <TextField
                                id="product-name"
                                value={name}
                                onChange={(e) => setName(e.currentTarget.value)}
                              />
                            </Field>
                            <Field label="SKU" htmlFor="product-sku" error={skuError}>
                              <TextField
                                id="product-sku"
                                value={sku}
                                onChange={(e) => setSku(e.currentTarget.value)}
                              />
                            </Field>
                          </div>
                          <Field label="Status" htmlFor="product-status">
                            <Select
                              id="product-status"
                              value={isActive}
                              onChange={(e) => setIsActive(e.currentTarget.value)}
                              options={STATUS_OPTIONS}
                            />
                          </Field>
                          <Field label="Description" htmlFor="product-description">
                            <TextArea
                              id="product-description"
                              rows={5}
                              value={description}
                              onChange={(e) => setDescription(e.currentTarget.value)}
                            />
                          </Field>
                          <div>
                            <Button
                              type="submit"
                              disabled={saving || !canUpdate}
                              title={access.reason("update") ?? undefined}
                            >
                              {saving ? "Saving…" : "Save changes"}
                            </Button>
                          </div>
                        </fieldset>
                      </form>
                    ),
                  },
                  {
                    value: "activity",
                    label: "Activity",
                    content: (
                      <div className="pt-2">
                        <Timeline
                          items={[
                            {
                              id: "created",
                              actor: "System",
                              timestamp: new Date(product.createdAt).toLocaleString(),
                              dateTime: product.createdAt,
                              body: "Product created.",
                            },
                            {
                              id: "updated",
                              actor: "System",
                              timestamp: new Date(product.updatedAt).toLocaleString(),
                              dateTime: product.updatedAt,
                              body: "Product last updated.",
                            },
                          ]}
                        />
                      </div>
                    ),
                  },
                ]}
              />
            </Card>
          }
          side={
            <>
              <Card aria-labelledby="product-prices-title">
                <CardHeader
                  id="product-prices-title"
                  title="Prices"
                  subtitle="One unit price per currency."
                />
                <section aria-label="Price list">
                  {product.prices.length === 0 ? (
                    <EmptyState
                      className="py-6"
                      title="No prices yet"
                      description="Add a currency price so deals and quotes can reference it."
                    />
                  ) : (
                    <dl className="flex flex-col gap-2">
                      {product.prices.map((price) => (
                        <div
                          key={price.id}
                          className="flex items-center justify-between gap-3 rounded-[16px] bg-surface-2 px-3 py-2.5"
                        >
                          <dt className="rounded-pill bg-surface-1 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-ink-secondary">
                            {price.currency}
                          </dt>
                          <dd className="text-[17px] font-semibold tabular-nums text-ink-primary">
                            {formatAmount(price.unitAmount)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {canUpdate ? (
                    <form onSubmit={savePrice} className="mt-4 flex flex-col gap-3">
                      <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-2">
                        <Field label="Currency" htmlFor="price-currency">
                          <TextField
                            id="price-currency"
                            value={priceCurrency}
                            onChange={(e) => setPriceCurrency(e.currentTarget.value)}
                            placeholder="USD"
                            maxLength={3}
                          />
                        </Field>
                        <Field label="Amount" htmlFor="price-amount">
                          <TextField
                            id="price-amount"
                            value={priceAmount}
                            onChange={(e) => setPriceAmount(e.currentTarget.value)}
                            placeholder="19.99"
                            inputMode="decimal"
                          />
                        </Field>
                      </div>
                      {priceError !== null ? (
                        <p role="alert" className="text-sm text-bad">
                          {priceError}
                        </p>
                      ) : null}
                      <div>
                        <Button type="submit" size="sm" variant="secondary">
                          Save price
                        </Button>
                      </div>
                    </form>
                  ) : null}
                </section>
              </Card>

              <Card aria-labelledby="product-about-title">
                <CardHeader id="product-about-title" title="About" />
                <PropertyList
                  items={[
                    {
                      label: "SKU",
                      value: <span className="font-mono text-[13px]">{product.sku}</span>,
                    },
                    { label: "Status", value: product.isActive ? "Active" : "Inactive" },
                    {
                      label: "Prices",
                      value: <span className="tabular-nums">{product.prices.length}</span>,
                    },
                    { label: "Created", value: new Date(product.createdAt).toLocaleDateString() },
                  ]}
                />
                {product.description ? (
                  <div className="mt-4 rounded-[16px] bg-surface-2 p-4">
                    <h3 className="text-[12px] font-semibold text-ink-muted">Description</h3>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">
                      {product.description}
                    </p>
                  </div>
                ) : null}
              </Card>
            </>
          }
        />
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Archive ${product.name}?`}
        description="The product moves to trash and can be restored."
        confirmLabel="Archive"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
