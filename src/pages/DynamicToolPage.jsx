import React from 'react';
import { useParams, Link } from 'react-router-dom';
import { getToolBySlug } from '../config/toolsRegistry';
import ToolWorkspace from '../components/workspace/ToolWorkspace';
import ToolGuard from '../components/common/ToolGuard';
import { AlertCircle, ArrowLeft } from 'lucide-react';

export default function DynamicToolPage({ activePdfFile = null, onActivePdfChange = null }) {
  const { slug } = useParams();
  const tool = getToolBySlug(slug);

  if (!tool) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full p-8 rounded-[18px] bg-[var(--s)] border border-[var(--line)] space-y-4">
          <div className="w-12 h-12 rounded-[14px] bg-[var(--s2)] text-[var(--acc)] flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h1 className="font-display font-bold text-lg text-[var(--tx)]">Tool not found</h1>
          <p className="text-xs text-[var(--mu)]">
            No tool found for &ldquo;<span className="font-mono text-[var(--tx)]">{slug}</span>&rdquo;.
          </p>
          <div className="pt-2">
            <Link
              to="/"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[14px] bg-[var(--acc)] hover:bg-[var(--acc2)] text-[var(--ink)] font-semibold text-xs transition-colors duration-150"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to all tools</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ToolGuard toolKey={tool.id} toolName={tool.title}>
      <ToolWorkspace
        key={slug}
        tool={tool}
        activePdfFile={activePdfFile}
        onActivePdfChange={onActivePdfChange}
      />
    </ToolGuard>
  );
}
