import type { CellInput, RowInput, Styles } from "jspdf-autotable";
import {
  formatPrecioExport,
  type AgrupacionListaPrecios,
  type DatosListaPreciosExportable,
  type ItemListaPreciosExportable,
  type OpcionesPresentacionListaPrecios,
} from "@/lib/lista-precios-export-types";

export interface GrupoListaPrecios {
  grupoNombre: string | null;
  items: ItemListaPreciosExportable[];
}

export function agruparItemsListaPrecios(
  items: ItemListaPreciosExportable[],
  agruparPor: AgrupacionListaPrecios
): GrupoListaPrecios[] {
  if (agruparPor === "NINGUNA") {
    return [{ grupoNombre: null, items }];
  }

  const mapa = new Map<string, ItemListaPreciosExportable[]>();
  for (const item of items) {
    const key = agruparPor === "MARCA" ? item.marca || "Sin Marca" : item.categoria || "General";
    const list = mapa.get(key);
    if (list) list.push(item);
    else mapa.set(key, [item]);
  }

  return Array.from(mapa.entries()).map(([grupoNombre, grupoItems]) => ({
    grupoNombre,
    items: grupoItems,
  }));
}

function sanitizeFilenamePart(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

export function buildNombreArchivoLista(
  datos: DatosListaPreciosExportable,
  extension: "pdf" | "xlsx"
): string {
  const fecha = datos.fecha_emision_iso.slice(0, 10);
  const listaSlug = sanitizeFilenamePart(datos.lista.nombre) || "General";
  const empresaSlug = sanitizeFilenamePart(datos.empresa.nombre_fantasia) || "Lista";
  return `Lista_Precios_${empresaSlug}_${listaSlug}_${fecha}.${extension}`;
}

export async function descargarListaPreciosExcel(
  datos: DatosListaPreciosExportable,
  opciones: OpcionesPresentacionListaPrecios
): Promise<void> {
  const XLSX = await import("xlsx");
  const fechaStr = new Date(datos.fecha_emision_iso).toLocaleDateString("es-AR");
  const hayDestacados = datos.items.some((i) => i.actualizado_reciente);

  const headers: string[] = [];
  if (opciones.mostrarCodigo) headers.push("Código");
  headers.push("Producto", "Marca", "Categoría");
  if (opciones.mostrarUnidad) headers.push("Unidad");
  if (opciones.mostrarStock) headers.push("Disponibilidad");
  headers.push("Moneda", "Precio");
  if (hayDestacados) headers.push("Estado");

  const rows: (string | number)[][] = [
    [datos.empresa.nombre_fantasia.toUpperCase()],
    [
      [
        datos.empresa.razon_social,
        datos.empresa.cuit ? `CUIT: ${datos.empresa.cuit}` : "",
        datos.empresa.telefono ? `Tel: ${datos.empresa.telefono}` : "",
      ]
        .filter(Boolean)
        .join("  |  "),
    ],
    [datos.empresa.direccion || ""],
    [],
    [`LISTA DE PRECIOS: ${datos.lista.nombre}`, `Emisión: ${fechaStr}`, `Artículos: ${datos.total_items}`],
    [`Alcance: ${datos.resumen_filtros.join(" · ")}`],
    [],
    headers,
  ];

  const firstDataRowIndex = rows.length;
  const priceColIndex = headers.indexOf("Precio");

  for (const item of datos.items) {
    const row: (string | number)[] = [];
    if (opciones.mostrarCodigo) row.push(item.codigo_articulo);
    row.push(item.nombre_producto, item.marca, item.categoria);
    if (opciones.mostrarUnidad) row.push(item.unidad_label);
    if (opciones.mostrarStock) row.push(item.stock_disponible > 0 ? "Disponible" : "Consultar");
    row.push(item.moneda, item.precio_final);
    if (hayDestacados) row.push(item.actualizado_reciente ? "NUEVO PRECIO" : "");
    rows.push(row);
  }

  if (opciones.notaPie.trim()) {
    rows.push([], [opciones.notaPie.trim()]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Formato numérico profesional en la columna de precios
  if (priceColIndex >= 0) {
    for (let r = firstDataRowIndex; r < firstDataRowIndex + datos.items.length; r++) {
      const cellRef = XLSX.utils.encode_cell({ r, c: priceColIndex });
      const cell = ws[cellRef];
      if (cell && typeof cell.v === "number") {
        cell.z = "#,##0.00";
      }
    }
  }

  // Anchos de columna automáticos acotados
  const colCount = headers.length;
  const colWidths = Array.from({ length: colCount }, (_, colIdx) => {
    let maxLen = String(headers[colIdx] || "").length + 2;
    for (let r = firstDataRowIndex; r < firstDataRowIndex + datos.items.length; r++) {
      const val = rows[r]?.[colIdx];
      const len = val !== undefined && val !== null ? String(val).length + 2 : 0;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(Math.max(maxLen, 10), 46) };
  });
  ws["!cols"] = colWidths;

  const wb = XLSX.utils.book_new();
  const sheetName = sanitizeFilenamePart(datos.lista.nombre).slice(0, 28) || "Lista de Precios";
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, buildNombreArchivoLista(datos, "xlsx"));
}

async function cargarImagenParaPdf(url: string): Promise<{ dataUrl: string; format: "PNG" | "JPEG" } | null> {
  try {
    if (!url) return null;
    if (url.startsWith("data:image/png")) return { dataUrl: url, format: "PNG" };
    if (url.startsWith("data:image/jpeg") || url.startsWith("data:image/jpg")) {
      return { dataUrl: url, format: "JPEG" };
    }
    if (url.startsWith("data:image/svg")) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return null;

    const blob = await resp.blob();
    if (!blob.type.startsWith("image/") || blob.type.includes("svg")) return null;

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ""));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });

    if (!dataUrl) return null;
    return {
      dataUrl,
      format: blob.type.includes("png") ? "PNG" : "JPEG",
    };
  } catch {
    return null;
  }
}

export async function descargarListaPreciosPDF(
  datos: DatosListaPreciosExportable,
  opciones: OpcionesPresentacionListaPrecios
): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  const fechaStr = new Date(datos.fecha_emision_iso).toLocaleDateString("es-AR");

  // Banda superior elegante
  doc.setFillColor(15, 23, 42); // Slate 900
  doc.rect(0, 0, pageWidth, 34, "F");

  let textStartX = marginX;
  if (datos.empresa.logo_url) {
    const logo = await cargarImagenParaPdf(datos.empresa.logo_url);
    if (logo) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(marginX, 6, 22, 22, 2, 2, "F");
        doc.addImage(logo.dataUrl, logo.format, marginX + 1.5, 7.5, 19, 19, undefined, "FAST");
        textStartX = marginX + 26;
      } catch {
        textStartX = marginX;
      }
    }
  }

  // Datos empresa izquierda
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(datos.empresa.nombre_fantasia.toUpperCase().slice(0, 34), textStartX, 13);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(203, 213, 225);
  const subEmpresa = [
    datos.empresa.razon_social,
    datos.empresa.cuit ? `CUIT ${datos.empresa.cuit}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (subEmpresa) doc.text(subEmpresa.slice(0, 62), textStartX, 18.5);

  const contacto = [datos.empresa.direccion, datos.empresa.telefono, datos.empresa.redes_sociales]
    .filter(Boolean)
    .join("  |  ");
  if (contacto) doc.text(contacto.slice(0, 68), textStartX, 23.5);

  // Bloque título derecha
  doc.setTextColor(129, 140, 248);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("LISTA DE PRECIOS", pageWidth - marginX, 11, { align: "right" });

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text(datos.lista.nombre.slice(0, 24), pageWidth - marginX, 17, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(203, 213, 225);
  doc.text(`Emisión: ${fechaStr}  ·  ${datos.total_items} ítems`, pageWidth - marginX, 23.5, {
    align: "right",
  });

  // Franja de alcance / filtros
  doc.setFillColor(241, 245, 249); // Slate 100
  doc.roundedRect(marginX, 38, contentWidth, 9, 1.5, 1.5, "F");
  doc.setTextColor(51, 65, 85);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  const resumenTxt = `Alcance: ${datos.resumen_filtros.join(" · ")}`;
  const resumenCorto = doc.splitTextToSize(resumenTxt, contentWidth - 6)[0] || resumenTxt;
  doc.text(resumenCorto, marginX + 3, 43.7);

  // Columnas dinámicas
  const headRow: string[] = [];
  if (opciones.mostrarCodigo) headRow.push("Código");
  headRow.push("Descripción");
  if (opciones.agruparPor !== "MARCA") headRow.push("Marca");
  if (opciones.agruparPor !== "CATEGORIA") headRow.push("Categoría");
  if (opciones.mostrarUnidad) headRow.push("Unid.");
  if (opciones.mostrarStock) headRow.push("Disp.");
  headRow.push("Precio");

  const colCount = headRow.length;
  const priceColIdx = colCount - 1;
  const codeColIdx = opciones.mostrarCodigo ? 0 : -1;
  const unitColIdx = headRow.indexOf("Unid.");
  const stockColIdx = headRow.indexOf("Disp.");

  const grupos = agruparItemsListaPrecios(datos.items, opciones.agruparPor);
  const bodyRows: RowInput[] = [];

  for (const grupo of grupos) {
    if (grupo.grupoNombre) {
      bodyRows.push([
        {
          content: `${opciones.agruparPor === "MARCA" ? "MARCA" : "CATEGORÍA"}: ${grupo.grupoNombre.toUpperCase()} (${grupo.items.length})`,
          colSpan: colCount,
          styles: {
            fillColor: [238, 242, 255],
            textColor: [49, 46, 129],
            fontStyle: "bold",
            fontSize: 8.5,
            cellPadding: { top: 2.2, bottom: 2.2, left: 3, right: 3 },
          },
        },
      ]);
    }

    for (const item of grupo.items) {
      const desc = item.actualizado_reciente
        ? `${item.nombre_producto}  [NUEVO PRECIO]`
        : item.nombre_producto;

      const row: CellInput[] = [];
      if (opciones.mostrarCodigo) row.push(item.codigo_articulo);
      row.push(desc);
      if (opciones.agruparPor !== "MARCA") row.push(item.marca);
      if (opciones.agruparPor !== "CATEGORIA") row.push(item.categoria);
      if (opciones.mostrarUnidad) row.push(item.unidad_label);
      if (opciones.mostrarStock) row.push(item.stock_disponible > 0 ? "Disponible" : "Consultar");
      row.push(formatPrecioExport(item.precio_final, item.moneda));
      bodyRows.push(row);
    }
  }

  const columnStyles: Record<string, Partial<Styles>> = {
    [String(priceColIdx)]: { halign: "right", fontStyle: "bold", cellWidth: 28, textColor: [15, 23, 42] },
  };
  if (codeColIdx >= 0) {
    columnStyles[String(codeColIdx)] = { cellWidth: 22, textColor: [100, 116, 139], fontSize: 7.8 };
  }
  if (unitColIdx >= 0) {
    columnStyles[String(unitColIdx)] = { halign: "center", cellWidth: 15, fontSize: 7.8 };
  }
  if (stockColIdx >= 0) {
    columnStyles[String(stockColIdx)] = { halign: "center", cellWidth: 21, fontSize: 7.8 };
  }

  autoTable(doc, {
    startY: 50,
    head: [headRow],
    body: bodyRows,
    margin: { left: marginX, right: marginX, top: 14, bottom: 18 },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.3,
      cellPadding: { top: 2.2, bottom: 2.2, left: 2.5, right: 2.5 },
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      textColor: [30, 41, 59],
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles,
  });

  const totalPaginas = doc.getNumberOfPages();
  const notaPie = opciones.notaPie.trim() || "Precios sujetos a modificación sin previo aviso.";

  for (let p = 1; p <= totalPaginas; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const notaCortada = doc.splitTextToSize(notaPie, contentWidth - 35)[0] || notaPie;
    doc.text(notaCortada, marginX, pageHeight - 8);
    doc.text(`Página ${p} de ${totalPaginas}`, pageWidth - marginX, pageHeight - 8, {
      align: "right",
    });
  }

  doc.save(buildNombreArchivoLista(datos, "pdf"));
}
