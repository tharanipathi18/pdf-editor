import React from 'react';
import { useParams, Link } from 'react-router-dom';
import { getToolBySlug } from '../config/toolsRegistry';
import ToolWorkspace from '../components/workspace/ToolWorkspace';
import { AlertCircle, ArrowLeft } from 'lucide-react';

export default function DynamicToolPage({ activePdfFile = null, onActivePdfChange = null }) {
  const { slug } = useParams();
  const tool = getToolBySlug(slug);

  if (!tool) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div className="max-w-md p-8 rounded-xl bg-white border border-gray-200 space-y-4">
          <div className="w-10 h-10 rounded-lg bg-gray-100 text-gray-500 flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5" />
          </div>
          <h2 className="text-base font-bold text-gray-900">Tool Not Found</h2>
          <p className="text-xs text-gray-500">
            No tool found for "<span className="font-mono text-gray-800">{slug}</span>".
          </p>
          <div className="pt-2">
            <Link
              to="/"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-black text-white font-semibold text-xs hover:bg-[#BDEB7F] hover:text-black transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Browse All Tools</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Passing key={slug} guarantees component remount and clean state reset upon URL route change
  return (
    <ToolWorkspace
      key={slug}
      tool={tool}
      activePdfFile={activePdfFile}
      onActivePdfChange={onActivePdfChange}
    />
  );
}
