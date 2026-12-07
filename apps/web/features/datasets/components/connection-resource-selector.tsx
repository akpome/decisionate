"use client"

import { useState } from "react"

type ResourceSelection = {
  title: string
  defaults: string[]
  options: { value: string; label: string }[]
}

// Defaults apply until a connection has saved objects. Option order also
// determines the order sent to the API, regardless of the order of clicks.
export const RESOURCE_SELECTIONS = new Map<string, ResourceSelection>([
  ["freshbooks", {
    title: "FreshBooks objects to ingest", defaults: ["invoices"],
    options: [
      { value: "profile", label: "Profile" },
      { value: "invoices", label: "Invoices" },
      { value: "expenses", label: "Expenses" },
      { value: "payments", label: "Payments" },
      { value: "clients", label: "Clients" },
      { value: "chart_of_accounts", label: "Chart of accounts" },
      { value: "credit_notes", label: "Credit notes" },
      { value: "projects", label: "Projects" },
    ],
  }],
  ["quickbooks", {
    title: "QuickBooks resources to ingest", defaults: ["invoices"],
    options: [
      { value: "invoices", label: "Invoices" },
      { value: "customers", label: "Customers" },
      { value: "payments", label: "Payments" },
      { value: "sales_receipts", label: "Sales receipts" },
      { value: "estimates", label: "Estimates" },
      { value: "bills", label: "Bills" },
      { value: "purchases", label: "Purchases / expenses" },
      { value: "vendors", label: "Vendors" },
      { value: "products_services", label: "Products and services" },
      { value: "accounts", label: "Accounts" },
    ],
  }],
  ["xero", {
    title: "Xero objects to ingest", defaults: ["invoices"],
    options: [
      { value: "invoices", label: "Invoices" },
      { value: "contacts", label: "Contacts" },
      { value: "payments", label: "Payments" },
      { value: "credit_notes", label: "Credit notes" },
      { value: "quotes", label: "Quotes" },
      { value: "purchase_orders", label: "Purchase orders" },
      { value: "accounts", label: "Accounts / chart of accounts" },
      { value: "items", label: "Items / products and services" },
    ],
  }],
  ["zoho_books", {
    title: "Zoho Books objects to ingest", defaults: ["invoices"],
    options: [
      { value: "invoices", label: "Invoices" },
      { value: "contacts", label: "Contacts" },
      { value: "expenses", label: "Expenses" },
      { value: "customer_payments", label: "Customer payments" },
      { value: "credit_notes", label: "Credit notes" },
      { value: "estimates", label: "Estimates" },
      { value: "sales_orders", label: "Sales orders" },
      { value: "projects", label: "Projects" },
      { value: "items", label: "Items / products and services" },
    ],
  }],
  ["sage", {
    title: "Sage Cloud Accounting objects to ingest", defaults: ["sales_invoices"],
    options: [
      { value: "sales_invoices", label: "Sales invoices" },
      { value: "purchase_invoices", label: "Purchase invoices" },
      { value: "sales_credit_notes", label: "Sales credit notes" },
      { value: "purchase_credit_notes", label: "Purchase credit notes" },
      { value: "contacts", label: "Contacts" },
      { value: "ledger_accounts", label: "Ledger accounts" },
      { value: "products", label: "Products" },
      { value: "services", label: "Services" },
      { value: "bank_accounts", label: "Bank accounts" },
      { value: "payments", label: "Contact payments" },
      { value: "other_payments", label: "Other payments" },
      { value: "journals", label: "Journals" },
    ],
  }],
  ["hubspot", {
    title: "HubSpot objects to ingest", defaults: ["deals"],
    options: [
      { value: "contacts", label: "Contacts" },
      { value: "companies", label: "Companies" },
      { value: "deals", label: "Deals" },
      { value: "tickets", label: "Tickets" },
    ],
  }],
  ["salesforce", {
    title: "Salesforce objects to ingest", defaults: ["opportunities"],
    options: [
      { value: "accounts", label: "Accounts" },
      { value: "leads", label: "Leads" },
      { value: "opportunities", label: "Opportunities" },
    ],
  }],
  ["lightspeed_x", {
    title: "Lightspeed X-Series resources to ingest", defaults: ["sales"],
    options: [
      { value: "sales", label: "Sales" },
      { value: "customers", label: "Customers" },
      { value: "products", label: "Products" },
    ],
  }],
  ["lightspeed_k", {
    title: "Lightspeed K-Series resources to ingest", defaults: ["sales", "products"],
    options: [
      { value: "sales", label: "Sales" },
      { value: "products", label: "Menu items / products" },
    ],
  }],
  ["lightspeed_o", {
    title: "Lightspeed O-Series resources to ingest", defaults: ["sales", "customers", "products"],
    options: [
      { value: "sales", label: "Completed orders / sales" },
      { value: "customers", label: "Customers" },
      { value: "products", label: "Products" },
    ],
  }],
])

export function ConnectionResourceSelector({
  selection: { title, options },
  selectedValues,
  disabled,
  onChange,
}: {
  selection: ResourceSelection
  selectedValues: string[]
  disabled: boolean
  onChange: (resources: string[]) => void
}) {
  // Show the choice immediately. The parent keys this component by the saved
  // selection so a server-confirmed change resets this local view.
  const [selectedResourceValues, setSelectedResourceValues] = useState(selectedValues)
  const selectedResources = new Set(selectedResourceValues)

  function handleChange(resource: string, checked: boolean) {
    const nextResources = new Set(selectedResourceValues)
    if (checked) {
      nextResources.add(resource)
    } else {
      nextResources.delete(resource)
    }

    // Every active sync needs at least one object to import.
    if (!nextResources.size) return

    const nextSelectedValues = options
      .map((option) => option.value)
      .filter((option) => nextResources.has(option))
    setSelectedResourceValues(nextSelectedValues)
    onChange(nextSelectedValues)
  }

  return (
    <fieldset className="h-full min-w-0 rounded-xl border border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] p-3">
      <legend className="px-1 text-xs font-medium uppercase tracking-wide text-[var(--decisionate-brand-primary-text)]">
        {title}
      </legend>
      <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 @min-[21rem]:grid-cols-2 @min-[39rem]:grid-cols-3">
        {options.map((option) => (
          <label
            key={option.value}
            title={
              selectedResourceValues.length === 1 &&
              selectedResources.has(option.value)
                ? "At least one object must remain selected"
                : undefined
            }
            className="flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700"
          >
            <input
              type="checkbox"
              checked={selectedResources.has(option.value)}
              disabled={
                disabled ||
                (selectedResourceValues.length === 1 &&
                  selectedResources.has(option.value))
              }
              onChange={(event) =>
                handleChange(
                  option.value,
                  event.target.checked
                )
              }
              className="h-4 w-4 shrink-0 rounded border-gray-300 text-[var(--decisionate-brand-primary)] focus:ring-[var(--decisionate-brand-primary-ring)]"
            />
            <span className="min-w-0 break-words">
              {option.label}
            </span>
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-[var(--decisionate-brand-primary-text)]">
        At least one object is required. Each selected object creates or updates a separate dataset.
      </p>
    </fieldset>
  )
}
