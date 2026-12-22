"use client"

import Image from "next/image"
import { BarChart2, Package, Skull, Target } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { buildGoalChip } from "@/lib/goal-setup"
import { formatNumber } from "@/lib/number-input"
import { METRIC_GOAL_LABEL, getMetricTargetCopy } from "@/lib/osrs-metrics"
import { cn, getOptimizedImageUrl } from "@/lib/utils"
import type { GoalNodeData } from "./types"

interface GoalRowContentProps {
  description: string
  targetValue: number
  /** Set for an item Goal: the icon and base name shown before the description. */
  item?: { imageUrl: string; baseName: string } | null
  /** Set for an XP / Kills Goal: picks the badge ("XP", "Kills", "Activity"). */
  metric?: { metricType: string } | null
  /** Softer text, for a Goal that is not saved yet. */
  muted?: boolean
}

/**
 * The inside of a Goal row: kind icon and badge, description and target.
 * A fragment, so the caller decides the wrapping element.
 */
export function GoalRowContent({
  description,
  targetValue,
  item,
  metric,
  muted = false,
}: GoalRowContentProps) {
  return (
    <>
      {item ? (
        <>
          <Image
            src={getOptimizedImageUrl(item.imageUrl)}
            alt={item.baseName}
            width={24}
            height={24}
            className="h-6 w-6 shrink-0 object-contain"
          />
          <Badge variant="secondary" className="shrink-0 text-xs">
            <Package className="mr-1 h-3 w-3" />
            Item
          </Badge>
        </>
      ) : metric ? (
        <>
          <BarChart2
            aria-hidden="true"
            className="text-info h-4 w-4 shrink-0"
          />
          <Badge
            variant="secondary"
            className="shrink-0 text-xs"
            title={METRIC_GOAL_LABEL}
          >
            {getMetricTargetCopy(metric.metricType).badge}
          </Badge>
        </>
      ) : (
        <Target aria-hidden="true" className="text-success h-4 w-4 shrink-0" />
      )}
      <span
        className={cn(
          "min-w-0 text-sm wrap-anywhere",
          muted && "text-muted-foreground"
        )}
      >
        {description}
      </span>
      <Badge variant="outline" className="shrink-0 text-xs">
        Target: {formatNumber(targetValue)}
      </Badge>
    </>
  )
}

/** The name and amount of a Goal card: "Zulrah" and "50 kills", or "× 2". */
export function describeGoalCard(goal: GoalNodeData): {
  label: string
  target: string
} {
  const { label, target } = buildGoalChip({
    key: goal.id,
    goalType: goal.goalType,
    description: goal.description,
    targetValue: goal.targetValue,
    metricType: goal.metricGoal?.metricType,
    metricName: goal.metricGoal?.metricName,
  })
  return { label, target: (target ?? "").replace(/^x/, "× ") }
}

/**
 * The inside of a one-line Goal card on the Goal canvas: icon, name and amount.
 * A fragment, like `GoalRowContent`.
 */
export function GoalCardContent({ goal }: { goal: GoalNodeData }) {
  const { label, target } = describeGoalCard(goal)
  const item = goal.goalType === "item" ? goal.itemGoal : null
  const metric = goal.goalType === "metric" ? goal.metricGoal : null
  const MetricIcon = metric?.metricType === "boss" ? Skull : BarChart2

  return (
    <>
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center",
          item && "osrs-slot rounded-sm"
        )}
      >
        {item ? (
          <Image
            src={getOptimizedImageUrl(item.imageUrl)}
            alt=""
            width={24}
            height={24}
            draggable={false}
            className="size-[22px] object-contain"
          />
        ) : metric ? (
          <MetricIcon aria-hidden="true" className="text-info size-[18px]" />
        ) : (
          <Target aria-hidden="true" className="text-success size-[18px]" />
        )}
      </span>
      <span className="min-w-0 flex-1 leading-tight font-medium wrap-anywhere">
        {label}
      </span>
      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
        {target}
      </span>
    </>
  )
}
