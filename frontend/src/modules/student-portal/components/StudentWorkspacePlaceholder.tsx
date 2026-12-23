import React from 'react';
import { Link } from 'react-router-dom';
import { DashboardOverviewCard } from '../../../components/Dashboards/DashboardOverviewCard';
import { DashboardPageHeader } from '../../../components/Dashboards/DashboardPageHeader';

interface StudentWorkspacePlaceholderProps {
    title: string;
    subtitle: string;
    routePath: string;
    plannedContracts: readonly string[];
    description: string;
    boundaryNote: string;
}

export const StudentWorkspacePlaceholder: React.FC<StudentWorkspacePlaceholderProps> = ({
    title,
    subtitle,
    routePath,
    plannedContracts,
    description,
    boundaryNote,
}) => {
    return (
        <div className="mx-auto max-w-5xl space-y-6">
            <DashboardPageHeader title={title} subtitle={subtitle} />

            <DashboardOverviewCard title="Workspace Status (Foundation Ready — Backend Pending)">
                <div className="space-y-4 text-sm text-gray-700">
                    <div
                        role="status"
                        className="rounded-md border border-amber-200 bg-amber-50 p-4 text-amber-950"
                    >
                        <p className="font-semibold">Awaiting Backend & Feature Step Implementation</p>
                        <p className="mt-1 text-xs leading-relaxed text-amber-900">
                            This workspace is established as a route and contract foundation in Step
                            7.10. Live student records, counts, grades, attendance figures, and
                            financial balances will appear only once backend `/student/*` endpoints
                            and workspace UI steps are implemented.
                        </p>
                    </div>

                    <p className="leading-relaxed text-gray-700">{description}</p>

                    <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs sm:grid-cols-2">
                        <div>
                            <p className="font-semibold text-gray-600">Mounted Route</p>
                            <p className="mt-1 font-mono text-gray-900">{routePath}</p>
                        </div>
                        <div>
                            <p className="font-semibold text-gray-600">Self-Scoped API Contracts</p>
                            <ul className="mt-1 list-inside list-disc space-y-0.5 font-mono text-gray-800">
                                {plannedContracts.map((contract) => (
                                    <li key={contract}>{contract}</li>
                                ))}
                            </ul>
                        </div>
                    </div>

                    <p className="text-xs text-gray-500">{boundaryNote}</p>

                    <div className="pt-2">
                        <Link
                            to="/student"
                            className="inline-flex items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-2"
                        >
                            Back to Student Dashboard
                        </Link>
                    </div>
                </div>
            </DashboardOverviewCard>
        </div>
    );
};
