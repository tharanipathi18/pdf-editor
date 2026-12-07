import React from 'react';
import {
  Combine,
  Split,
  LayoutGrid,
  Minimize2,
  PenTool,
  FileSignature,
  Stamp,
  Image,
  FileImage,
  FileText,
  FileType,
  ShieldCheck,
  Camera,
  Presentation,
  FileQuestion
} from 'lucide-react';

const ICON_MAP = {
  Combine,
  Split,
  LayoutGrid,
  Minimize2,
  PenTool,
  FileSignature,
  Stamp,
  Image,
  FileImage,
  FileText,
  FileType,
  ShieldCheck,
  Camera,
  Presentation,
};

export default function ToolIcon({ name, className = "w-6 h-6", ...props }) {
  const IconComponent = ICON_MAP[name] || FileQuestion;
  return <IconComponent className={className} {...props} />;
}

