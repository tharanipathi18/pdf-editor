export const CATEGORIES = [
  "All",
  "Organize",
  "Optimize",
  "Edit & Sign",
  "Convert",
  "Security"
];

export const TOOLS_REGISTRY = [
  {
    id: "merge-pdf",
    title: "Merge PDF",
    slug: "merge-pdf",
    category: "Organize",
    description: "Combine multiple PDF documents into a single, cohesive file in any order you choose.",
    badge: "Popular",
    icon: "Combine",
    multipleFiles: true,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Merge PDF",
    seoSteps: [
      {
        step: 1,
        title: "Select your PDF files",
        desc: "Drag and drop or browse to choose two or more PDF files from your device."
      },
      {
        step: 2,
        title: "Reorder pages or documents",
        desc: "Arrange your PDFs in the exact sequence you want them to be stitched together."
      },
      {
        step: 3,
        title: "Download combined PDF",
        desc: "Click Merge to instantly generate and download your unified PDF locally in your browser."
      }
    ],
    faqs: [
      {
        question: "Are my merged PDF files kept private?",
        answer: "Yes, 100%. DOOM PDF runs entirely client-side inside your web browser. Your files never get uploaded to any external server or cloud."
      },
      {
        question: "Is there a limit on how many PDFs I can combine?",
        answer: "You can combine up to 25 MB total file size at once without creating an account or paying any fees."
      }
    ]
  },
  {
    id: "split-pdf",
    title: "Split PDF",
    slug: "split-pdf",
    category: "Organize",
    description: "Separate one or more pages from your PDF file, or extract individual page ranges into separate files.",
    badge: "Fast",
    icon: "Split",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Split PDF",
    seoSteps: [
      {
        step: 1,
        title: "Choose the PDF to split",
        desc: "Upload the target PDF document you wish to extract pages from."
      },
      {
        step: 2,
        title: "Define page split ranges",
        desc: "Specify exact page ranges (e.g., 1-3, 5, 8-10) or choose to split every page into a standalone PDF."
      },
      {
        step: 3,
        title: "Save split files",
        desc: "Click Split PDF to generate your separate document files packaged in an instant zip or PDF download."
      }
    ],
    faqs: [
      {
        question: "Can I extract only even or odd pages?",
        answer: "Yes, you can specify custom page range sequences or extract single individual sheets directly in the configuration stage."
      },
      {
        question: "Does splitting reduce the quality of text or vector graphics?",
        answer: "Not at all. Page splitting retains the original resolution, embedded fonts, vectors, and vector fidelity without re-compression loss."
      }
    ]
  },
  {
    id: "organize-pdf",
    title: "Organize PDF",
    slug: "organize-pdf",
    category: "Organize",
    description: "Sort, rotate, duplicate, or delete individual pages within your PDF file with an interactive visual preview.",
    badge: "Essential",
    icon: "LayoutGrid",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Save Organized PDF",
    seoSteps: [
      {
        step: 1,
        title: "Upload your document",
        desc: "Select the PDF file you need to rearrange or clean up."
      },
      {
        step: 2,
        title: "Reorder and rotate pages",
        desc: "Drag thumbnails to reorder pages, rotate upside-down pages 90 or 180 degrees, or delete unwanted pages."
      },
      {
        step: 3,
        title: "Export clean PDF",
        desc: "Confirm your layout and download the freshly restructured PDF file instantly."
      }
    ],
    faqs: [
      {
        question: "Can I delete pages from a PDF?",
        answer: "Yes, simply hover over any page thumbnail in the organizer stage and tap delete to remove it from the final export."
      },
      {
        question: "Can I rotate individual pages instead of the whole file?",
        answer: "Yes, each page has independent rotation controls (clockwise 90°, 180°, and 270°)."
      }
    ]
  },
  {
    id: "compress-pdf",
    title: "Compress PDF",
    slug: "compress-pdf",
    category: "Optimize",
    description: "Reduce PDF file size while maintaining the best possible visual clarity for emailing and fast web loading.",
    badge: "Most Used",
    icon: "Minimize2",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Compress PDF",
    seoSteps: [
      {
        step: 1,
        title: "Upload large PDF",
        desc: "Choose the bulky PDF file you need to slim down for sharing or storage."
      },
      {
        step: 2,
        title: "Select compression tier",
        desc: "Choose between Extreme (maximum compression), Recommended (balanced size and quality), or Low compression."
      },
      {
        step: 3,
        title: "Download optimized file",
        desc: "Click Compress to strip redundant metadata and downsample images client-side for rapid sharing."
      }
    ],
    faqs: [
      {
        question: "How much file size reduction can I expect?",
        answer: "Depending on whether the original PDF contains high-resolution embedded raster images or uncompressed metadata, reductions often range between 30% to 75%."
      },
      {
        question: "Will hyperlinks and bookmarks still work after compression?",
        answer: "Yes, structural navigation tags, annotations, and hyperlinks are preserved during client-side compression."
      }
    ]
  },
  {
    id: "edit-pdf",
    title: "Edit PDF",
    slug: "edit-pdf",
    category: "Edit & Sign",
    description: "Add custom text, annotations, shapes, highlights, and callout notes directly onto your PDF pages.",
    badge: "Interactive",
    serverPowered: true,
    icon: "PenTool",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Apply Edits & Save",
    seoSteps: [
      {
        step: 1,
        title: "Select PDF to annotate",
        desc: "Upload the document you want to mark up or fill out."
      },
      {
        step: 2,
        title: "Add text, boxes, or highlighters",
        desc: "Use the built-in annotation toolset to place text boxes, freehand shapes, and highlight key sections."
      },
      {
        step: 3,
        title: "Save modified document",
        desc: "Click Apply to burn the annotations cleanly into your downloadable PDF."
      }
    ],
    faqs: [
      {
        question: "How does the direct text editor modify existing PDF text?",
        answer: "The Direct PDF Editor executes exclusively on our dedicated PyMuPDF engine, performing high-precision vector redaction and reinsertion directly at original coordinates with font and color matching for pristine layout preservation."
      },
      {
        question: "Are my edited PDFs kept private and deleted immediately?",
        answer: "Yes, 100%. Files sent to the precision engine exist only in volatile memory for the duration of the request, are deleted immediately after download, and any leftover temp directories are purged every 3 minutes. Zero retention."
      }
    ]
  },
  {
    id: "sign-pdf",
    title: "Sign PDF",
    slug: "sign-pdf",
    category: "Edit & Sign",
    description: "Draw your digital signature, upload a signature image, or type your name to sign documents in seconds.",
    badge: "High Security",
    icon: "FileSignature",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Sign & Download",
    seoSteps: [
      {
        step: 1,
        title: "Upload contract or agreement",
        desc: "Select the document requiring an authorized signature or initials."
      },
      {
        step: 2,
        title: "Create and position signature",
        desc: "Draw your signature on the interactive canvas, type your initials, or upload a transparent PNG signature."
      },
      {
        step: 3,
        title: "Stamp and finalize",
        desc: "Place and scale your signature on the target page and download the legally signed document."
      }
    ],
    faqs: [
      {
        question: "Is my signature stored on a server?",
        answer: "No. Your signature is drawn and rendered purely inside your local browser memory and is never uploaded anywhere."
      },
      {
        question: "Can I add multiple signatures or date stamps?",
        answer: "Yes, you can stamp date badges, initials, and primary signatures on multiple pages."
      }
    ]
  },
  {
    id: "watermark-pdf",
    title: "Watermark & Page Numbers",
    slug: "watermark-pdf",
    category: "Edit & Sign",
    description: "Stamp confidentiality watermarks, custom branding text, or sequential page numbers onto your documents.",
    badge: "Customizable",
    icon: "Stamp",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Apply Watermark & Numbers",
    seoSteps: [
      {
        step: 1,
        title: "Upload your PDF",
        desc: "Choose the target document that requires watermarking or pagination."
      },
      {
        step: 2,
        title: "Configure stamp & pagination",
        desc: "Enter text (e.g. 'CONFIDENTIAL' or 'DRAFT'), select font opacity and angle, or configure 'Page X of Y' numbering."
      },
      {
        step: 3,
        title: "Download stamped PDF",
        desc: "Generate your professionally branded and sequentially numbered PDF instantly."
      }
    ],
    faqs: [
      {
        question: "Can I control the opacity and angle of the watermark?",
        answer: "Yes, you can adjust transparency, font size, diagonal rotation (45°), and layer placement (over or under text)."
      },
      {
        question: "Can I exclude the first page or cover sheet from page numbers?",
        answer: "Yes, you can set page numbering to start at any page index."
      }
    ]
  },
  {
    id: "jpg-to-pdf",
    title: "JPG to PDF",
    slug: "jpg-to-pdf",
    category: "Convert",
    description: "Convert JPG, PNG, and WebP images into clean, standardized multi-page PDF documents.",
    badge: "Universal",
    icon: "Image",
    multipleFiles: true,
    acceptedTypes: [".jpg", ".jpeg", ".png", ".webp", "image/jpeg", "image/png", "image/webp"],
    actionLabel: "Convert Images to PDF",
    seoSteps: [
      {
        step: 1,
        title: "Upload your pictures",
        desc: "Drag and drop one or multiple images in JPG, PNG, or WebP format."
      },
      {
        step: 2,
        title: "Adjust orientation and margins",
        desc: "Select portrait or landscape orientation, fit-to-page options, and custom margin padding."
      },
      {
        step: 3,
        title: "Compile to PDF",
        desc: "Click Convert to instantly assemble your pictures into a polished PDF document."
      }
    ],
    faqs: [
      {
        question: "Can I combine multiple different image formats into one PDF?",
        answer: "Yes! You can mix JPG, PNG, and WebP files together; DOOM PDF will stitch them sequentially into a single PDF."
      },
      {
        question: "Will image quality degrade during conversion?",
        answer: "No, DOOM PDF embeds your images at their native pixel resolution without lossy re-encoding unless specified."
      }
    ]
  },
  {
    id: "pdf-to-jpg",
    title: "PDF to JPG",
    slug: "pdf-to-jpg",
    category: "Convert",
    description: "Extract every page of a PDF document into high-resolution JPG or PNG image files.",
    badge: "High Res",
    icon: "FileImage",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Convert PDF to JPG",
    seoSteps: [
      {
        step: 1,
        title: "Select your PDF",
        desc: "Upload the PDF document whose pages you want to render as standalone images."
      },
      {
        step: 2,
        title: "Pick resolution & format",
        desc: "Choose between standard web resolution (150 DPI) or ultra crisp print rendering (300 DPI)."
      },
      {
        step: 3,
        title: "Download ZIP or single images",
        desc: "All converted pages will be rendered directly via PDF.js canvas and packaged for rapid local download."
      }
    ],
    faqs: [
      {
        question: "How are multi-page documents delivered?",
        answer: "Single-page files download directly as a JPG, while multi-page documents are bundled cleanly into a ZIP archive."
      },
      {
        question: "Does this require an internet connection once loaded?",
        answer: "No! Once the web application is loaded in your browser, PDF rendering runs fully offline client-side."
      }
    ]
  },
  {
    id: "pdf-to-word",
    title: "PDF to Word",
    slug: "pdf-to-word",
    category: "Convert",
    description: "Extract text and structured paragraphs from your PDF into an editable Word document (.docx).",
    badge: "Smart Extract",
    serverPowered: true,
    icon: "FileText",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Convert to Word (.docx)",
    seoSteps: [
      {
        step: 1,
        title: "Upload your PDF",
        desc: "Choose the PDF file with textual content you want to convert into editable text."
      },
      {
        step: 2,
        title: "Extract text structure",
        desc: "DOOM PDF extracts text streams, layout blocks, and paragraphs directly in your browser."
      },
      {
        step: 3,
        title: "Download Word file (.docx)",
        desc: "Get an editable .docx file ready for Microsoft Word, Google Docs, or LibreOffice."
      }
    ],
    faqs: [
      {
        question: "How does DOOM PDF preserve complex PDF layouts during Word conversion?",
        answer: "Powered by our dedicated backend engine, DOOM PDF uses pdf2docx to reconstruct columns, tables, headers, footers, and font metrics with 99% fidelity matching Microsoft Word."
      },
      {
        question: "Are my converted files stored or retained?",
        answer: "Zero retention: files exist only for the duration of the request, are deleted immediately afterwards, and any leftover temp directory is purged within 3 minutes. Files are never stored, logged, or used for AI training."
      }
    ]
  },
  {
    id: "word-to-pdf",
    title: "Word to PDF",
    slug: "word-to-pdf",
    category: "Convert",
    description: "Convert Microsoft Word documents (.docx) into clean, standard PDF files with preserved formatting.",
    badge: "Clean Output",
    serverPowered: true,
    icon: "FileType",
    multipleFiles: false,
    acceptedTypes: [
      ".doc",
      ".docx",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ],
    actionLabel: "Convert to PDF",
    seoSteps: [
      {
        step: 1,
        title: "Select Word document (.docx)",
        desc: "Upload your document created in Microsoft Word, LibreOffice, or Google Docs."
      },
      {
        step: 2,
        title: "Parse document styles",
        desc: "Native LibreOffice Headless layout engine renders fonts, tables, margins, and page breaks with 1:1 fidelity."
      },
      {
        step: 3,
        title: "Download PDF",
        desc: "Export your document as a locked, standardized vector PDF suitable for distribution."
      }
    ],
    faqs: [
      {
        question: "Does Word to PDF preserve 2-column and academic layouts?",
        answer: "Yes. Powered by headless LibreOffice with Microsoft-compatible font metrics (Liberation, Carlito, Caladea), complex 2-column IEEE papers, mathematical equations, and headers/footers convert with 100% fidelity."
      },
      {
        question: "How does DOOM PDF ensure zero retention during conversion?",
        answer: "Files sent to the LibreOffice conversion server exist in volatile memory only for the duration of the request, are deleted immediately after download, and any leftover temp directory is purged within 3 minutes. Nothing is logged or retained."
      }
    ]
  },
  {
    id: "ppt-to-pdf",
    title: "PPT to PDF",
    slug: "ppt-to-pdf",
    category: "Convert",
    description: "Convert PowerPoint presentations (.ppt and .pptx) into crisp vector PDF slides with preserved layouts and fonts.",
    badge: "Clean Slides",
    serverPowered: true,
    icon: "Presentation",
    multipleFiles: false,
    acceptedTypes: [
      ".ppt",
      ".pptx",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ],
    actionLabel: "Convert to PDF",
    seoSteps: [
      {
        step: 1,
        title: "Select PowerPoint file (.ppt / .pptx)",
        desc: "Upload a presentation created in Microsoft PowerPoint, LibreOffice Impress, or Google Slides."
      },
      {
        step: 2,
        title: "Render vector slide layouts",
        desc: "Headless LibreOffice Impress exports every slide, chart, and typography style accurately."
      },
      {
        step: 3,
        title: "Preview & download PDF",
        desc: "Rename your output filename if needed, inspect every slide, or open directly in Edit PDF."
      }
    ],
    faqs: [
      {
        question: "Are both .ppt and .pptx slide decks supported?",
        answer: "Yes. Both legacy PowerPoint (.ppt) and modern OOXML (.pptx) decks convert cleanly via our headless LibreOffice Impress backend."
      },
      {
        question: "Are slide fonts, tables, and charts preserved?",
        answer: "Yes. With system font packages (Liberation, Carlito, Caladea, DejaVu, Noto) and vector PDF export, slide layouts remain sharp at any zoom level."
      }
    ]
  },
  {
    id: "scan-pdf",
    title: "Scan to PDF",
    slug: "scan-pdf",
    category: "Convert",
    description: "Scan paper documents, receipts, or notes with your webcam or mobile camera and create crisp, professional PDFs.",
    badge: "New",
    icon: "Camera",
    multipleFiles: true,
    acceptedTypes: [".jpg", ".jpeg", ".png", ".webp", "image/*"],
    actionLabel: "Save Scanned PDF",
    seoSteps: [
      {
        step: 1,
        title: "Capture or upload pages",
        desc: "Use your device camera to snap document pages in real time, or upload photos from your camera roll."
      },
      {
        step: 2,
        title: "Apply document filter & organize",
        desc: "Enhance legibility with one-click B&W Document Scan filter, rotate, or reorder pages in sequence."
      },
      {
        step: 3,
        title: "Save multi-page PDF",
        desc: "Export your scanned pages into an optimized, high-clarity A4 PDF file directly in your browser."
      }
    ],
    faqs: [
      {
        question: "Does Scan to PDF work on smartphones?",
        answer: "Yes! On mobile devices, clicking capture opens your phone's native camera for instant high-resolution document photography."
      },
      {
        question: "Are my camera feeds or photos uploaded to any server?",
        answer: "No. Your camera stream is processed strictly in your local browser memory using HTML5 Canvas and client-side PDF generation. Zero images leave your device."
      }
    ]
  },
  {
    id: "protect-pdf",
    title: "Protect & Unlock PDF",
    slug: "protect-pdf",
    category: "Security",
    description: "Encrypt your PDF with standard AES password protection or remove known passwords for easy access.",
    badge: "Client-Side AES",
    icon: "ShieldCheck",
    multipleFiles: false,
    acceptedTypes: [".pdf", "application/pdf"],
    actionLabel: "Protect / Unlock PDF",
    seoSteps: [
      {
        step: 1,
        title: "Select PDF file",
        desc: "Upload the PDF document you wish to lock with a password or unlock."
      },
      {
        step: 2,
        title: "Set or provide password",
        desc: "Enter a strong passphrase to encrypt your document, or enter the existing password to decrypt and export."
      },
      {
        step: 3,
        title: "Download secured PDF",
        desc: "Retrieve your secured PDF file protected with industry-standard PDF encryption."
      }
    ],
    faqs: [
      {
        question: "Can someone recover my file if I lose the password?",
        answer: "No. Strong encryption cannot be cracked without the password. Make sure to keep your password in a safe place."
      },
      {
        question: "Is my password sent over the network?",
        answer: "Never! Both the encryption and decryption processes occur strictly within your browser's local sandbox."
      }
    ]
  }
];

export const getToolBySlug = (slug) => {
  return TOOLS_REGISTRY.find((tool) => tool.slug === slug || tool.id === slug);
};

export const getToolsByCategory = (category) => {
  if (!category || category === "All") return TOOLS_REGISTRY;
  return TOOLS_REGISTRY.filter((tool) => tool.category === category);
};

