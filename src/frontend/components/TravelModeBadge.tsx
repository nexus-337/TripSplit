"use client";

import {
  BedDouble,
  Bike,
  Bus,
  Car,
  Compass,
  Footprints,
  MoreHorizontal,
  Plane,
  ShoppingBag,
  TrainFront,
  Utensils,
} from "lucide-react";
import type { ExpenseCategory, TravelMode } from "@/contracts/types";

export const TRAVEL_MODE_META: Record<
  TravelMode,
  { label: string; color: string; strokeDasharray?: string }
> = {
  CAR: { label: "Car / Cab", color: "#22d3ee" },
  BUS: { label: "Bus", color: "#f59e0b" },
  TRAIN: { label: "Train", color: "#818cf8" },
  FLIGHT: { label: "Flight", color: "#38bdf8", strokeDasharray: "6, 8" },
  BIKE: { label: "Bike / Scooter", color: "#10b981" },
  WALK: { label: "Walking", color: "#f472b6", strokeDasharray: "2, 6" },
};

export function TravelModeIcon({
  mode,
  className = "h-4 w-4",
}: {
  mode: TravelMode;
  className?: string;
}) {
  switch (mode) {
    case "CAR":
      return <Car className={className} />;
    case "BUS":
      return <Bus className={className} />;
    case "TRAIN":
      return <TrainFront className={className} />;
    case "FLIGHT":
      return <Plane className={className} />;
    case "BIKE":
      return <Bike className={className} />;
    case "WALK":
      return <Footprints className={className} />;
  }
}

export const CATEGORY_META: Record<
  ExpenseCategory,
  { label: string; color: string }
> = {
  STAY: { label: "Stay", color: "#6366f1" },
  FOOD: { label: "Food", color: "#f59e0b" },
  TRANSPORT: { label: "Transport", color: "#06b6d4" },
  ACTIVITIES: { label: "Activities", color: "#10b981" },
  SHOPPING: { label: "Shopping", color: "#ec4899" },
  OTHER: { label: "Other", color: "#94a3b8" },
};

export function CategoryIcon({
  category,
  className = "h-4 w-4",
}: {
  category: ExpenseCategory;
  className?: string;
}) {
  switch (category) {
    case "STAY":
      return <BedDouble className={className} />;
    case "FOOD":
      return <Utensils className={className} />;
    case "TRANSPORT":
      return <Car className={className} />;
    case "ACTIVITIES":
      return <Compass className={className} />;
    case "SHOPPING":
      return <ShoppingBag className={className} />;
    case "OTHER":
      return <MoreHorizontal className={className} />;
  }
}
