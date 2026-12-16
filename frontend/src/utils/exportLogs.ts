import * as XLSX from "xlsx"

function escapeCsvCell(value: unknown): string {
  let text = String(value ?? "")
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`
  }
  return `"${text.replace(/"/g, '""')}"`
}

export function exportRowsToFile(
  rows: Record<string, string | number | null | undefined>[],
  filenameBase: string,
  format: "csv" | "xlsx",
  sheetName = "Logs",
): void {
  if (rows.length === 0) return
  const headers = Object.keys(rows[0])

  if (format === "csv") {
    const csv = [
      headers.map(escapeCsvCell).join(","),
      ...rows.map((row) =>
        headers.map((header) => escapeCsvCell(row[header])).join(","),
      ),
    ].join("\r\n")

    const blob = new Blob(["\uFEFF", csv], {
      type: "text/csv;charset=utf-8",
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `${filenameBase}.csv`
    link.click()
    URL.revokeObjectURL(url)
    return
  }

  const worksheet = XLSX.utils.json_to_sheet(rows)
  worksheet["!cols"] = headers.map((header) => ({
    wch: Math.max(header.length + 2, 16),
  }))
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName)
  XLSX.writeFile(workbook, `${filenameBase}.xlsx`)
}
