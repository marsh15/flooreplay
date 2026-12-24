import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { useAuth } from '@/components/Auth'
import { Limits, PageHeader, Section, StatusTag } from '@/components/board'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PolicyDiff } from '@/components/decisions/PolicyDiff'
import { RegressionTable } from '@/components/decisions/RegressionTable'
import { RetryButton } from '@/components/decisions/RetryButton'
import { WorkspacePicker } from '@/components/decisions/WorkspacePicker'
import { refreshReplays } from '@/lib/decision-cache'
import { useDecisionWorkspace } from '@/lib/decision-workspace'
import {
  adoptPolicy,
  getPolicyDiff,
  getRegressionRun,
  latestRegressionRun,
  listPolicies,
  startRegressionRun,
} from '@/lib/decisions'
import type { PolicyList, PolicySummary, RegressionRun } from '@/lib/decisions-types'
import { ApiError } from '@/lib/http'

export function ReplayLab() {
  const { epoch } = useAuth()
  const workspace = useDecisionWorkspace()
  return (
    <div className="space-y-8">
      <PageHeader title="Replay lab">
        <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
          Compare a candidate policy with the adopted policy across the frozen order case suite.
          Adoption needs a stored complete run and a written acknowledgement for each regression.
        </p>
      </PageHeader>
      <WorkspacePicker />
      {/* Everything below belongs to one workspace and session, so a switch starts afresh. */}
      <WorkspaceLab key={`${workspace}:${epoch}`} scope={[workspace, epoch]} />
    </div>
  )
}

type Scope = readonly [workspace: string, epoch: number]

function WorkspaceLab({ scope }: { scope: Scope }) {
  const [selected, setSelected] = useState('')
  const [notice, setNotice] = useState('')
  const policies = useQuery({
    queryKey: ['decisions', 'policies', ...scope],
    queryFn: listPolicies,
  })
  if (policies.isPending) return <p role="status">Loading policy list…</p>
  if (policies.isError)
    return (
      <Limits tone="danger" role="alert">
        <p className="mb-2">The policy list could not be loaded.</p>
        <RetryButton onRetry={() => policies.refetch()}>Retry policies</RetryButton>
      </Limits>
    )
  const { adopted, policies: all } = policies.data
  const engine = all.find((policy) => policy.digest === adopted)?.engine_version
  const comparable = all.filter((policy) => policy.engine_version === engine)
  const choices = comparable.filter((policy) => policy.digest !== adopted)
  const candidate = choices.find((policy) => policy.digest === selected) ?? choices.at(0)

  return (
    <>
      <Section
        title="Candidate policy"
        detail="The selected digest identifies an immutable policy version."
      >
        <label className="block max-w-xl space-y-1 text-sm font-medium" htmlFor="candidate-policy">
          Candidate policy
          <select
            aria-label="Candidate policy"
            id="candidate-policy"
            className="h-10 w-full truncate rounded-sm border border-input bg-card px-3 shadow-[var(--shadow-control)] focus-visible:outline-2"
            value={candidate?.digest ?? ''}
            onChange={(event) => {
              setSelected(event.currentTarget.value)
              setNotice('')
            }}
          >
            {comparable.map((policy) => (
              <option
                key={policy.digest}
                value={policy.digest}
                disabled={policy.digest === adopted}
              >
                {policy.label} · {policy.digest}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs break-all text-muted-foreground">
          Adopted: <span className="font-mono">{adopted}</span>
          {candidate ? <> · Engine {candidate.engine_version}</> : null}
        </p>
      </Section>
      {candidate ? (
        <CandidateRun
          key={candidate.digest}
          scope={scope}
          adopted={adopted}
          candidate={candidate}
          notice={notice}
          onNotice={setNotice}
        />
      ) : (
        <Section title="Policy changes">
          <p role="status">No candidate policy is available.</p>
          {notice ? <p role="status">{notice}</p> : null}
        </Section>
      )}
    </>
  )
}

/**
 * One candidate's comparison and stored run. The query cache holds the run, so the page never
 * keeps a second copy. Callbacks passed to `mutate` are dropped once another candidate is
 * chosen, so a late answer cannot change what is shown for it.
 */
function CandidateRun({
  scope,
  adopted,
  candidate,
  notice,
  onNotice,
}: {
  scope: Scope
  adopted: PolicyList['adopted']
  candidate: PolicySummary
  notice: string
  onNotice: (notice: string) => void
}) {
  const client = useQueryClient()
  const [acknowledgements, setAcknowledgements] = useState<Record<string, string>>({})
  const runKey = ['decisions', 'latest-run', ...scope, candidate.digest]
  const diff = useQuery({
    queryKey: ['decisions', 'policy-diff', ...scope, adopted, candidate.digest],
    queryFn: () => getPolicyDiff(adopted, candidate.digest),
  })
  const stored = useQuery({
    queryKey: runKey,
    queryFn: () => latestRegressionRun(candidate.digest),
    retry: false,
  })
  // A lookup that began earlier must not overwrite the run just received.
  const showRun = async (run: RegressionRun) => {
    await client.cancelQueries({ queryKey: runKey })
    client.setQueryData(runKey, run)
  }
  const start = useMutation({
    mutationFn: () => startRegressionRun({ policy_digest: candidate.digest }),
    onSuccess: showRun,
  })
  const refresh = useMutation({ mutationFn: getRegressionRun, onSuccess: showRun })
  const adopt = useMutation({
    mutationFn: adoptPolicy,
    onSuccess: async () => {
      onNotice('Policy adopted')
      // Every order without a named policy now replays under the adopted one.
      await refreshReplays(client)
    },
  })
  const run = start.isPending ? null : stored.data
  const regressions = run?.cases.filter((item) => item.classification === 'REGRESSION') ?? []
  // Why Adopt is unavailable for the run on screen, when an acknowledgement would not change it.
  const blocked = !run
    ? ''
    : !run.complete
      ? 'This run is incomplete. Run the comparison again.'
      : run.baseline_digest !== adopted || run.engine_version !== candidate.engine_version
        ? 'This run compared against an earlier policy or engine. Run the comparison again.'
        : ''
  const adoptable = Boolean(
    run &&
    !blocked &&
    run.policy_digest === candidate.digest &&
    regressions.every((item) => acknowledgements[item.case_id]?.trim()),
  )
  const incomplete = 'Run is incomplete; adoption stays disabled.'
  const message = notice || (run ? 'Latest stored regression run loaded.' : '')

  function onStart() {
    onNotice('')
    start.mutate(undefined, {
      onSuccess: (result) => {
        setAcknowledgements({})
        onNotice(result.complete ? 'Stored regression run loaded.' : incomplete)
      },
      onError: (error) =>
        onNotice(
          error instanceof ApiError && (error.status === 401 || error.status === 404)
            ? 'Running a regression needs a signed-in member of a private workspace. The public demo shows stored runs only.'
            : 'The regression run could not be stored. Try again.',
        ),
    })
  }

  function onRefresh(runId: string) {
    refresh.mutate(runId, {
      onSuccess: (result) =>
        onNotice(result.complete ? 'Stored regression run refreshed.' : incomplete),
      onError: () => onNotice('The stored run could not be refreshed.'),
    })
  }

  function onAdopt(runId: string) {
    adopt.mutate(
      { run_id: runId, acknowledgements },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) {
            // The run is out of date or already used: the answer says which, and a retry cannot help.
            onNotice(error.message)
            void client.invalidateQueries({ queryKey: ['decisions', 'policies', ...scope] })
          } else if (error instanceof ApiError && error.status === 403) {
            onNotice('Only an owner can adopt a policy.')
          } else if (error instanceof ApiError && [401, 404].includes(error.status)) {
            onNotice(
              'Adopting a policy needs a signed-in owner of a private workspace. The public demo is read-only.',
            )
          } else {
            onNotice('Policy adoption failed. Review the acknowledgements and retry.')
          }
        },
      },
    )
  }

  return (
    <>
      <Section
        title="Policy changes"
        detail="Parameter changes between the adopted and candidate digests."
      >
        {diff.isPending ? <p role="status">Loading policy changes…</p> : null}
        {diff.isError ? (
          <Limits tone="danger" role="alert">
            <p className="mb-2">The policy changes could not be loaded.</p>
            <RetryButton onRetry={() => diff.refetch()}>Retry policy changes</RetryButton>
          </Limits>
        ) : null}
        {diff.data ? <PolicyDiff changes={diff.data.changes} /> : null}
      </Section>
      <Section
        title="Regression run"
        detail="Every case is compared against its stored expected outcome."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={onStart}
            disabled={start.isPending || refresh.isPending || adopt.isPending}
          >
            {start.isPending ? 'Running regression…' : 'Run regression'}
          </Button>
          {run ? (
            <Button
              variant="outline"
              onClick={() => onRefresh(run.id)}
              disabled={refresh.isPending}
            >
              {refresh.isPending ? 'Refreshing stored run…' : 'Refresh stored run'}
            </Button>
          ) : null}
        </div>
        {start.isError ? (
          <Limits tone="danger" role="alert">
            The regression run failed.
          </Limits>
        ) : null}
        {start.isPending || stored.data ? null : stored.isPending ? (
          <p role="status">Looking for a stored run…</p>
        ) : stored.isError ? (
          <Limits tone="danger" role="alert">
            <p className="mb-2">The stored run could not be loaded.</p>
            <RetryButton onRetry={() => stored.refetch()}>Retry stored run</RetryButton>
          </Limits>
        ) : (
          <p role="status">No stored run compares this candidate yet.</p>
        )}
        {run ? <RegressionTable run={run} /> : null}
      </Section>
      <Section
        title="Regression acknowledgements"
        detail="Write one acknowledgement for every REGRESSION classification."
      >
        {regressions.map((item) => (
          <label
            key={item.case_id}
            className="block max-w-3xl space-y-1 text-sm font-medium"
            htmlFor={`ack-${item.case_id}`}
          >
            Acknowledgement for {item.title}
            <Input
              id={`ack-${item.case_id}`}
              value={acknowledgements[item.case_id] ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value
                setAcknowledgements((current) => ({ ...current, [item.case_id]: value }))
              }}
              placeholder="Record why this regression is accepted."
            />
          </label>
        ))}
        {run && !regressions.length ? (
          <StatusTag tone="success">No regressions to acknowledge</StatusTag>
        ) : null}
        <Button
          onClick={() => run && onAdopt(run.id)}
          disabled={!adoptable || adopt.isPending || refresh.isPending}
        >
          {adopt.isPending ? 'Adopting…' : 'Adopt policy'}
        </Button>
        {blocked ? <p className="text-sm text-muted-foreground">{blocked}</p> : null}
        {message ? <p role="status">{message}</p> : null}
      </Section>
    </>
  )
}
