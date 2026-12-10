import { cloneElement, useCallback, useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../context/AuthContext'
import { api } from '../services/api'
import { QC_CHECKLIST } from '../data/qcChecklist'

const initialItem = { name: '', model: '', category: '', brand: '', warranty: '', serialized: true, purchasePrice: '', salesPrice: '' }
const initialVendor = { name: '', contact: '', paymentTerms: '', returnTerms: '', type: '' }
const itemFields = [
  { key: 'name', label: 'Item name', placeholder: 'e.g. Latitude 5420', required: true },
  { key: 'model', label: 'Model', placeholder: 'e.g. Latitude 5420' },
  { key: 'category', label: 'Category', placeholder: 'e.g. Laptop or accessory' },
  { key: 'brand', label: 'Brand', placeholder: 'e.g. Dell' },
  { key: 'warranty', label: 'Warranty', placeholder: 'e.g. 12 months' },
]
const vendorFields = [
  { key: 'name', label: 'Vendor name', placeholder: 'e.g. ABC Technologies', required: true },
  { key: 'contact', label: 'Contact information', placeholder: 'e.g. Name, phone or email' },
  { key: 'paymentTerms', label: 'Payment terms', placeholder: 'e.g. Net 30 days' },
  { key: 'returnTerms', label: 'Return / replacement terms', placeholder: 'e.g. Returns within 30 days' },
  { key: 'type', label: 'Vendor / service type', placeholder: 'e.g. Supplier or service centre' },
]
const emptyData = { items: [], vendors: [], orders: [], receipts: [], units: [], invoices: [] }
const tabs = ['Items', 'Vendors', 'Purchase Orders', 'GRN', 'QC', 'Repairs', 'Inventory', 'Invoices']
const actions = {
  'L1 Repair': [['l1-pass', 'L1 Pass'], ['l1-fail', 'L1 Fail']],
  'L1 Failed': [['return-vendor', 'Return to Vendor'], ['third-party', 'Send to Third Party']],
  'Third Party Repair': [['repair-received', 'Received: Send to QC']],
}

function Field({ label, required, hint, children }) {
  const hintId = useId()
  return <div className="min-w-0">
    <label className="block text-sm font-medium text-slate-700">
      <span>{label}{required && <span className="ml-1 text-red-600" aria-hidden="true">*</span>}</span>
      <span className="mt-1.5 block">{hint ? cloneElement(children, { 'aria-describedby': hintId }) : children}</span>
    </label>
    {hint && <p id={hintId} className="mt-1 text-xs text-slate-500">{hint}</p>}
  </div>
}

function Panel({ title, description, children }) {
  return <section className="space-y-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div><h2 className="text-lg font-semibold text-slate-900">{title}</h2>{description && <p className="mt-1 text-sm text-slate-500">{description}</p>}</div>
    {children}
  </section>
}

function Table({ headers, children, empty }) {
  if (empty) return <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">{empty}</div>
  return <div className="overflow-x-auto rounded-lg border border-slate-200">
    <table className="w-full min-w-[600px] text-left text-sm">
      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500"><tr>{headers.map((header) => <th scope="col" className="px-3 py-3" key={header}>{header}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
}

function Row({ children }) {
  return <tr className="border-t border-slate-100 [&>td]:px-3 [&>td]:py-3">{children}</tr>
}

function InvoiceDocument({ invoice }) {
  return <article className="invoice-document">
    <header className="invoice-document-header">
      <div><h2>Sales Invoice</h2><p>{invoice.number}</p></div>
      <div><p>Date: {new Date(invoice.createdAt).toLocaleDateString()}</p><p>Status: {invoice.status}</p></div>
    </header>
    <p className="invoice-customer"><strong>Customer:</strong> {invoice.customer}</p>
    <table>
      <thead><tr><th>Item</th><th>SKU</th><th>Serial / Unit ID</th><th>Price</th></tr></thead>
      <tbody>{invoice.lines.map((line) => <tr key={line._id}>
        <td>{line.item?.name || 'Unavailable'}</td>
        <td>{line.item?.sku || '—'}</td>
        <td>{line.unit?.serial || line.unit?._id || 'Unavailable'}</td>
        <td>{line.price.toFixed(2)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th colSpan="3">Total</th><td>{invoice.total.toFixed(2)}</td></tr></tfoot>
    </table>
  </article>
}

const input = (value, onChange, extra = {}) => <input className="input" value={value} onChange={(event) => onChange(event.target.value)} {...extra} />
const option = (value, label) => <option key={value} value={value}>{label}</option>

export default function Workflow() {
  const { user, can } = useAuth()
  const admin = can('grn')
  const [tab, setTab] = useState(admin ? 'Items' : 'QC')
  const [data, setData] = useState(emptyData)
  const [loaded, setLoaded] = useState(false)
  const [loadingData, setLoadingData] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [item, setItem] = useState(initialItem)
  const [vendor, setVendor] = useState(initialVendor)
  const [order, setOrder] = useState({ vendor: '', lines: [{ item: '', quantity: '1', purchasePrice: '' }] })
  const [receipt, setReceipt] = useState({ order: '', line: '', quantity: '1', serials: '', invoiceNumber: '', warehouse: '' })
  const [qcUnit, setQcUnit] = useState('')
  const [checks, setChecks] = useState(() => QC_CHECKLIST.map(() => ({ result: '', comment: '' })))
  const [summary, setSummary] = useState('')
  const [serialBody, setSerialBody] = useState('')
  const [serialSoft, setSerialSoft] = useState('')
  const [customer, setCustomer] = useState('')
  const [selected, setSelected] = useState([])
  const [previewInvoiceId, setPreviewInvoiceId] = useState('')
  const [serviceVendors, setServiceVendors] = useState({})

  const refresh = useCallback(async () => {
    const names = admin ? Object.keys(emptyData) : ['units']
    const responses = await Promise.all(names.map((name) => api(`/workflow/${name}`)))
    setData(Object.fromEntries(names.map((name, index) => [name, responses[index].data])))
    setLoaded(true)
  }, [admin])

  useEffect(() => {
    let active = true
    const names = admin ? Object.keys(emptyData) : ['units']
    Promise.all(names.map((name) => api(`/workflow/${name}`)))
      .then((responses) => { if (active) { setData(Object.fromEntries(names.map((name, index) => [name, responses[index].data]))); setLoaded(true) } })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoadingData(false) })
    return () => { active = false }
  }, [admin])

  const run = async (operation, success, after) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await operation()
      if (after) after()
      setNotice(success)
      await refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  const post = (path, body) => api(`/workflow/${path}`, { method: 'POST', body })
  const emptyState = (empty, loading) => loaded ? empty : loadingData ? loading : 'Unable to load data. Refresh the page to try again.'
  const setField = (setter) => (field) => (value) => setter((previous) => ({ ...previous, [field]: value }))
  const selectedOrder = data.orders?.find((entry) => entry._id === receipt.order)
  const selectedLine = selectedOrder?.lines.find((line) => line._id === receipt.line)
  const pending = data.units?.filter((unit) => unit.status === 'In QC') || []
  const repairUnits = data.units?.filter((unit) => actions[unit.status]) || []
  const ready = data.units?.filter((unit) => unit.status === 'Ready for Sale') || []
  const previewInvoice = data.invoices?.find((invoice) => invoice._id === previewInvoiceId)
  const resetQc = () => {
    setQcUnit('')
    setSummary('')
    setSerialBody('')
    setSerialSoft('')
    setChecks(QC_CHECKLIST.map(() => ({ result: '', comment: '' })))
  }

  return <div className="mx-auto max-w-7xl space-y-5">
    <div><h1 className="text-2xl font-bold text-slate-900">Purchase to Sale</h1><p className="text-sm text-slate-500">Welcome, {user.name}. Track each unit from receipt to sale.</p></div>
    {admin && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[
        ['Received units', data.units?.length || 0],
        ['In QC / Repair', data.units?.filter((unit) => ['In QC', 'L1 Repair', 'L1 Failed', 'Third Party Repair'].includes(unit.status)).length || 0],
        ['Ready for Sale', ready.length],
        ['Sold / Out', data.units?.filter((unit) => unit.status === 'Sold').length || 0],
      ].map(([label, count]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-sm text-slate-500">{label}</div><div className="mt-1 text-2xl font-bold">{loaded ? count : '—'}</div></div>)}
    </div>}
    <nav className="flex flex-wrap gap-2" aria-label="Workflow sections">
      {tabs.filter((name) => admin || name === 'QC').map((name) => <button key={name} type="button" aria-pressed={tab === name} onClick={() => { setTab(name); setError(''); setNotice('') }} className={`rounded-lg border px-3.5 py-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${tab === name ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700'}`}>{name}</button>)}
    </nav>
    {error && <div role="alert" className="rounded-md bg-red-100 p-3 text-red-700">{error}</div>}
    {notice && <div role="status" className="rounded-md bg-emerald-100 p-3 text-emerald-700">{notice}</div>}

    {tab === 'Items' && <Panel title="Item Master" description="Add products and set their default purchase and sales prices. SKU is generated when the item is created. Fields marked * are required.">
      <form className="grid gap-4 md:grid-cols-3" onSubmit={(event) => { event.preventDefault(); run(() => post('items', { ...item, purchasePrice: Number(item.purchasePrice), salesPrice: Number(item.salesPrice) }), 'Item created.', () => setItem(initialItem)) }}>
        {itemFields.map(({ key, label, placeholder, required }) => <Field key={key} label={label} required={required}>{input(item[key], setField(setItem)(key), { placeholder, required })}</Field>)}
        {['purchasePrice', 'salesPrice'].map((field) => <Field key={field} label={field === 'purchasePrice' ? 'Purchase price' : 'Sales price'} required>{input(item[field], setField(setItem)(field), { type: 'number', min: '0', step: '0.01', placeholder: 'e.g. 15000.00', required: true })}</Field>)}
        <Field label="Tracking" hint="Choose whether each unit has its own serial number."><select className="input" value={String(item.serialized)} onChange={(event) => setItem({ ...item, serialized: event.target.value === 'true' })}><option value="true">Serial per unit</option><option value="false">Non-serialized</option></select></Field>
        <div className="border-t border-slate-100 pt-4 md:col-span-3"><button disabled={busy} className="btn-primary w-full sm:w-auto">Create Item</button></div>
      </form>
      <div className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">Items</h3>
        <Table headers={['SKU', 'Name', 'Tracking', 'Purchase', 'Sales']} empty={!data.items?.length ? emptyState('No items added yet.', 'Loading items...') : null}>{data.items?.map((entry) => <Row key={entry._id}><td>{entry.sku}</td><td>{entry.name}</td><td>{entry.serialized ? 'Serialized' : 'Non-serialized'}</td><td>{entry.purchasePrice}</td><td>{entry.salesPrice}</td></Row>)}</Table>
      </div>
    </Panel>}

    {tab === 'Vendors' && <Panel title="Vendor Master" description="Save supplier and service centre details. Fields marked * are required.">
      <button type="button" disabled={busy} onClick={() => run(() => post('vendors/sync', {}), 'Vendor list synced.')} className="btn-secondary w-full sm:w-auto">Sync vendors from vendor API</button>
      <form className="grid gap-4 md:grid-cols-3" onSubmit={(event) => { event.preventDefault(); run(() => post('vendors', vendor), 'Vendor created.', () => setVendor(initialVendor)) }}>
        {vendorFields.map(({ key, label, placeholder, required }) => <Field key={key} label={label} required={required}>{input(vendor[key], setField(setVendor)(key), { placeholder, required })}</Field>)}
        <div className="border-t border-slate-100 pt-4 md:col-span-3"><button disabled={busy} className="btn-primary w-full sm:w-auto">Create Vendor</button></div>
      </form>
      <div className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">Vendors</h3>
        <Table headers={['Name', 'Contact', 'Payment terms', 'Return terms', 'Type']} empty={!data.vendors?.length ? emptyState('No vendors added yet.', 'Loading vendors...') : null}>{data.vendors?.map((entry) => <Row key={entry._id}><td>{entry.name}</td><td>{entry.contact}</td><td>{entry.paymentTerms}</td><td>{entry.returnTerms}</td><td>{entry.type}</td></Row>)}</Table>
      </div>
    </Panel>}

    {tab === 'Purchase Orders' && <Panel title="Create Purchase Order" description="Select a vendor and add the items you want to purchase. Fields marked * are required.">
      <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); run(() => post('orders', { vendor: order.vendor, lines: order.lines.map((line) => ({ ...line, quantity: Number(line.quantity), purchasePrice: Number(line.purchasePrice) })) }), 'Purchase order created.', () => setOrder({ vendor: '', lines: [{ item: '', quantity: '1', purchasePrice: '' }] })) }}>
        <div className="max-w-md"><Field label="Vendor" required><select className="input" required value={order.vendor} onChange={(event) => setOrder({ ...order, vendor: event.target.value })}><option value="">Select a vendor</option>{data.vendors?.map((entry) => option(entry._id, entry.name))}</select></Field></div>
        {order.lines.map((line, index) => <div key={index} className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-[2fr_1fr_1fr_auto]">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 md:col-span-4">Item {index + 1}</div>
          <Field label="Item" required><select className="input" required value={line.item} onChange={(event) => { const found = data.items.find((entry) => entry._id === event.target.value); setOrder({ ...order, lines: order.lines.map((entry, i) => i === index ? { ...entry, item: event.target.value, purchasePrice: found?.purchasePrice ?? '' } : entry) }) }}><option value="">Select an item</option>{data.items?.map((entry) => option(entry._id, `${entry.sku} - ${entry.name}`))}</select></Field>
          <Field label="Quantity" required>{input(line.quantity, (value) => setOrder({ ...order, lines: order.lines.map((entry, i) => i === index ? { ...entry, quantity: value } : entry) }), { type: 'number', min: '1', max: '1000', step: '1', placeholder: 'e.g. 10', required: true })}</Field>
          <Field label="Unit purchase price" required>{input(line.purchasePrice, (value) => setOrder({ ...order, lines: order.lines.map((entry, i) => i === index ? { ...entry, purchasePrice: value } : entry) }), { type: 'number', min: '0', step: '0.01', placeholder: 'e.g. 15000.00', required: true })}</Field>
          <button type="button" className="btn-secondary self-end" disabled={order.lines.length === 1} aria-label={`Remove item ${index + 1}`} onClick={() => setOrder({ ...order, lines: order.lines.filter((_, i) => i !== index) })}>Remove</button>
        </div>)}
        <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-4"><button type="button" className="btn-secondary" onClick={() => setOrder({ ...order, lines: [...order.lines, { item: '', quantity: '1', purchasePrice: '' }] })}>+ Add item</button><button disabled={busy} className="btn-primary">Create PO</button></div>
      </form>
      <div className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">Purchase orders</h3>
        <Table headers={['PO', 'Vendor', 'Items / Received']} empty={!data.orders?.length ? emptyState('No purchase orders created yet.', 'Loading purchase orders...') : null}>{data.orders?.map((entry) => <Row key={entry._id}><td>{entry.number}</td><td>{entry.vendor?.name}</td><td>{entry.lines.map((line) => `${line.item?.name}: ${line.received}/${line.quantity}`).join(', ')}</td></Row>)}</Table>
      </div>
    </Panel>}

    {tab === 'GRN' && <Panel title="Goods Receipt" description="Receive one purchase-order line per GRN. Every unit gets its own QC entry. Fields marked * are required.">
      <form className="grid gap-4 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); run(() => post('receipts', { ...receipt, quantity: Number(receipt.quantity), serials: receipt.serials.split('\n').map((serial) => serial.trim()).filter(Boolean) }), 'GRN created; units sent for QC.', () => setReceipt({ order: '', line: '', quantity: '1', serials: '', invoiceNumber: '', warehouse: '' })) }}>
        <Field label="Purchase order" required><select className="input" required value={receipt.order} onChange={(event) => setReceipt({ ...receipt, order: event.target.value, line: '', serials: '' })}><option value="">Select a purchase order</option>{data.orders?.map((entry) => option(entry._id, `${entry.number} - ${entry.vendor?.name}`))}</select></Field>
        <Field label="Order item" required><select className="input" required value={receipt.line} onChange={(event) => setReceipt({ ...receipt, line: event.target.value, serials: '' })}><option value="">Select an order item</option>{selectedOrder?.lines.filter((line) => line.received < line.quantity).map((line) => option(line._id, `${line.item?.name} (${line.quantity - line.received} remaining)`))}</select></Field>
        <Field label="Vendor invoice number" required>{input(receipt.invoiceNumber, setField(setReceipt)('invoiceNumber'), { required: true, placeholder: 'e.g. INV-1001' })}</Field>
        <Field label="Warehouse" required>{input(receipt.warehouse, setField(setReceipt)('warehouse'), { required: true, placeholder: 'e.g. Main warehouse' })}</Field>
        <Field label="Quantity" required hint={selectedLine ? `${selectedLine.quantity - selectedLine.received} units remaining on this order.` : 'Select an order item to see the remaining quantity.'}>{input(receipt.quantity, setField(setReceipt)('quantity'), { type: 'number', min: '1', max: selectedLine ? selectedLine.quantity - selectedLine.received : 1000, step: '1', placeholder: 'e.g. 5', required: true })}</Field>
        {selectedLine?.item?.serialized && <Field label="Serial numbers" required hint="Enter one unique serial number per line."><textarea className="input" rows="3" required placeholder={'e.g. SN-1001\nSN-1002'} value={receipt.serials} onChange={(event) => setReceipt({ ...receipt, serials: event.target.value })} /></Field>}
        <div className="border-t border-slate-100 pt-4 md:col-span-2"><button disabled={busy} className="btn-primary w-full sm:w-auto">Receive Goods</button></div>
      </form>
      <div className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">Goods receipts</h3>
        <Table headers={['GRN', 'PO', 'Vendor', 'Item', 'Quantity', 'Warehouse']} empty={!data.receipts?.length ? emptyState('No goods receipts created yet.', 'Loading goods receipts...') : null}>{data.receipts?.map((entry) => <Row key={entry._id}><td>{entry.number}</td><td>{entry.order?.number}</td><td>{entry.vendor?.name}</td><td>{entry.item?.name}</td><td>{entry.quantity}</td><td>{entry.warehouse}</td></Row>)}</Table>
      </div>
    </Panel>}

    {tab === 'QC' && <Panel title="Quality Check" description="Select a unit, complete all checks and add a comment for each failed check.">
      <div className="max-w-xl"><Field label="Unit awaiting QC" hint={loaded && !pending.length ? 'No units are awaiting QC.' : undefined}><select className="input" value={qcUnit} onChange={(event) => { resetQc(); setQcUnit(event.target.value) }}><option value="">Select a unit to inspect</option>{pending.map((unit) => option(unit._id, `${unit.item?.name} - ${unit.serial || unit._id} - ${unit.receipt?.number}`))}</select></Field></div>
      {qcUnit && <form className="space-y-4" onSubmit={(event) => event.preventDefault()}>
        <div className="grid gap-4 md:grid-cols-2"><Field label="Physical serial / asset number">{input(serialBody, setSerialBody, { placeholder: 'e.g. serial on the device label' })}</Field><Field label="BIOS / software serial number">{input(serialSoft, setSerialSoft, { placeholder: 'e.g. serial shown in BIOS' })}</Field></div>
        <Table headers={['#', 'Check', 'Result', 'Comment (required for fail)']}>{QC_CHECKLIST.map((label, index) => <Row key={label}><td>{index + 1}</td><td>{label}</td><td><select aria-label={`Result for ${label}`} className="input" value={checks[index].result} onChange={(event) => setChecks(checks.map((check, i) => i === index ? { ...check, result: event.target.value } : check))}><option value="">Select result</option><option value="pass">Pass</option><option value="fail">Fail</option></select></td><td>{input(checks[index].comment, (value) => setChecks(checks.map((check, i) => i === index ? { ...check, comment: value } : check)), { placeholder: 'Add inspection notes', 'aria-label': `Comment for ${label}` })}</td></Row>)}</Table>
        <Field label="Summary"><textarea className="input" rows="3" placeholder="Add any overall observations or issues" value={summary} onChange={(event) => setSummary(event.target.value)} /></Field>
        <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-4">{['PASS', 'REJECT'].map((decision) => <button key={decision} type="button" disabled={busy} className={decision === 'PASS' ? 'btn-primary' : 'btn-danger'} onClick={() => {
          if (checks.some((check) => !check.result)) { setError('Complete every QC check.'); return }
          if (checks.some((check) => check.result === 'fail' && !check.comment.trim())) { setError('A comment is required for every failed check.'); return }
          if (decision === 'PASS' && checks.some((check) => check.result === 'fail')) { setError('Cannot pass with failed checks.'); return }
          run(() => post(`units/${qcUnit}/qc`, { checks, summary, serialBody, serialSoft, decision }), `QC ${decision}; unit status updated.`, resetQc)
        }}>{decision === 'PASS' ? 'Pass QC' : 'Reject / Send to L1'}</button>)}</div>
      </form>}
    </Panel>}

    {tab === 'Repairs' && <Panel title="Repair and Further Action" description="Record the outcome of L1 repairs or select a service vendor for third-party repair.">
      <Table headers={['Unit', 'Vendor', 'Status', 'Action']} empty={!repairUnits.length ? emptyState('No units currently need repair.', 'Loading repair units...') : null}>{repairUnits.map((unit) => <Row key={unit._id}><td>{unit.item?.name} / {unit.serial || unit._id}</td><td>{unit.vendor?.name}</td><td>{unit.status}</td><td><div className="flex flex-wrap gap-2">
        {unit.status === 'L1 Failed' && <select aria-label={`Service vendor for ${unit.serial || unit._id}`} className="input" value={serviceVendors[unit._id] || ''} onChange={(event) => setServiceVendors({ ...serviceVendors, [unit._id]: event.target.value })}><option value="">Select service vendor</option>{data.vendors?.map((entry) => option(entry._id, `${entry.name}${entry.type ? ` (${entry.type})` : ''}`))}</select>}
        {actions[unit.status].map(([action, label]) => <button key={action} disabled={busy} className="btn-primary" onClick={() => {
          if (action === 'third-party' && !serviceVendors[unit._id]) { setError('Select a service vendor.'); return }
          run(() => post(`units/${unit._id}/action`, { action, ...(action === 'third-party' ? { serviceVendor: serviceVendors[unit._id] } : {}) }), 'Unit status updated.')
        }}>{label}</button>)}</div></td></Row>)}</Table>
    </Panel>}

    {tab === 'Inventory' && <Panel title="Inventory by Unit" description="Review each unit's status and movement history.">
      <Table headers={['Item', 'Serial / Unit ID', 'Physical / BIOS serial', 'GRN', 'Vendor', 'Status', 'History']} empty={!data.units?.length ? emptyState('No inventory units received yet.', 'Loading inventory...') : null}>{data.units?.map((unit) => <Row key={unit._id}><td>{unit.item?.name}</td><td>{unit.serial || unit._id}</td><td>{unit.serialBody || '—'} / {unit.serialSoft || '—'}</td><td>{unit.receipt?.number}</td><td>{unit.vendor?.name}</td><td>{unit.status}</td><td>{unit.history.map((entry) => `${entry.action}${entry.rtvNumber ? ` (${entry.rtvNumber})` : ''}${entry.serviceVendor ? ` (${entry.serviceVendor.name})` : ''}`).join(' → ')}</td></Row>)}</Table>
    </Panel>}

    {tab === 'Invoices' && <Panel title="Sales Invoice and Material Out" description="Select ready-for-sale units to create an invoice. Record material out after dispatch. Fields marked * are required.">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!selected.length) { setError('Select at least one ready unit.'); return } run(() => post('invoices', { customer, lines: selected.map((unitId) => ({ unit: unitId, price: ready.find((unit) => unit._id === unitId).item.salesPrice })) }), 'Invoice created; stock reserved.', () => { setCustomer(''); setSelected([]) }) }}>
        <div className="max-w-md"><Field label="Customer" required>{input(customer, setCustomer, { required: true, placeholder: 'e.g. Customer or company name' })}</Field></div>
        <div><h3 className="mb-1 text-sm font-semibold text-slate-900">Available units</h3><p className="mb-3 text-xs text-slate-500">Choose at least one unit for this invoice.</p>
          <Table headers={['Select', 'Item', 'Serial / Unit ID', 'Unit price']} empty={!ready.length ? emptyState('No units are ready for sale.', 'Loading available units...') : null}>{ready.map((unit) => <Row key={unit._id}><td><input type="checkbox" aria-label={`Select ${unit.item?.name} ${unit.serial || unit._id}`} checked={selected.includes(unit._id)} onChange={(event) => setSelected(event.target.checked ? [...selected, unit._id] : selected.filter((id) => id !== unit._id))} /></td><td>{unit.item?.name}</td><td>{unit.serial || unit._id}</td><td>{unit.item?.salesPrice}</td></Row>)}</Table>
        </div>
        <div className="border-t border-slate-100 pt-4"><button className="btn-primary w-full sm:w-auto" disabled={busy}>Create Invoice</button></div>
      </form>
      <div className="space-y-3"><h3 className="text-sm font-semibold text-slate-900">Sales invoices</h3>
        <Table headers={['Invoice', 'Customer', 'Items', 'Total', 'Status', 'Action']} empty={!data.invoices?.length ? emptyState('No sales invoices created yet.', 'Loading invoices...') : null}>{data.invoices?.map((entry) => <Row key={entry._id}><td>{entry.number}</td><td>{entry.customer}</td><td>{entry.lines.map((line) => `${line.item?.name} (${line.unit?.serial || line.unit?._id})`).join(', ')}</td><td>{entry.total}</td><td>{entry.status}</td><td><div className="flex flex-wrap gap-2"><button type="button" className="btn-secondary" aria-label={`View invoice ${entry.number}`} onClick={() => setPreviewInvoiceId(entry._id)}>View / Print</button>{entry.status === 'Reserved' && <button className="btn-primary" disabled={busy} onClick={() => run(() => post(`invoices/${entry._id}/material-out`), 'Material out completed.')}>Material Out</button>}</div></td></Row>)}</Table>
      </div>
      {previewInvoice && <section aria-label={`Invoice preview ${previewInvoice.number}`} className="space-y-4 rounded-lg border border-slate-200 p-4">
        <div className="flex flex-wrap gap-2"><button type="button" className="btn-primary" onClick={() => window.print()}>Print invoice</button><button type="button" className="btn-secondary" onClick={() => setPreviewInvoiceId('')}>Close preview</button></div>
        <InvoiceDocument invoice={previewInvoice} />
        {createPortal(<div className="invoice-print-copy"><InvoiceDocument invoice={previewInvoice} /></div>, document.body)}
      </section>}
    </Panel>}
  </div>
}
