"use client"

import { useState, useEffect } from "react"
import { Bell } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  getNotifications,
  markNotificationAsRead,
} from "@/app/actions/notifications"
import { Card } from "@/components/ui/card"
import Link from "next/link"
import Image from "next/image"
import getRandomFrog from "@/lib/getRandomFrog"
import { toast } from "@/hooks/use-toast"
import { getOptimizedImageUrl } from "@/lib/utils"

interface Notification {
  id: string
  message: string
  isRead: boolean
  createdAt: Date
  eventTitle: string
  eventId: string
  // Null for an Event-level notification (no Team, no Tile).
  teamName: string | null
  tileTitle: string | null
  tileImage: string | null
}

export function NotificationBell({ userId }: { userId: string }) {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)

  async function fetchNotifications() {
    const fetchedNotifications = await getNotifications(userId)
    setNotifications(fetchedNotifications)
    setUnreadCount(fetchedNotifications.filter((n) => !n.isRead).length)
  }

  useEffect(() => {
    // Fetch notifications immediately when component mounts
    fetchNotifications().catch((e) => console.error(e))

    // Set up interval to fetch notifications every 10 seconds
    const intervalId = setInterval(() => {
      fetchNotifications().catch((e) =>
        console.error("Error refreshing notifications:", e)
      )
    }, 10000)

    // Clean up interval when component unmounts
    return () => clearInterval(intervalId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleNotificationClick(notificationId: string) {
    const result = await markNotificationAsRead(notificationId)
    if (!result.success) {
      toast({
        title: "Error",
        description: result.error,
        variant: "destructive",
      })
    }
    fetchNotifications().catch((e) => console.error(e))
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unreadCount > 0
              ? `Notifications, ${unreadCount} unread`
              : "Notifications"
          }
        >
          <Bell aria-hidden="true" className="h-4 w-4" />
          {unreadCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute right-0 top-0 inline-flex -translate-y-1/2 translate-x-1/2 transform items-center justify-center rounded-sm border border-black bg-destructive px-1.5 py-1 text-xs font-bold leading-none text-destructive-foreground"
            >
              {unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(24rem,calc(100vw-1rem))] p-0"
        collisionPadding={8}
      >
        <div className="border-b p-4">
          <h4 className="font-medium">Notifications</h4>
        </div>
        <div className="max-h-[min(400px,var(--radix-popover-content-available-height))] overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="p-4 text-center text-muted-foreground">
              <p>No notifications</p>
            </div>
          ) : (
            notifications.map((notification) => (
              <Card
                key={notification.id}
                className={`relative m-2 border p-0 ${
                  notification.isRead
                    ? "bg-muted/40"
                    : "border-l-4 border-l-info bg-background shadow-md"
                }`}
                onClick={() => handleNotificationClick(notification.id)}
              >
                {!notification.isRead && (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-info"></span>
                )}
                <div className="flex gap-3 p-3">
                  {/* Tile image placeholder */}
                  <div className="relative h-12 w-12 shrink-0 osrs-slot sm:h-24 sm:w-24">
                    <Image
                      src={getOptimizedImageUrl(
                        notification.tileImage ?? getRandomFrog()
                      )}
                      alt="Tile"
                      fill
                      sizes="(min-width: 640px) 96px, 48px"
                      style={{ objectFit: "contain" }}
                      priority={false}
                    />
                  </div>

                  <div className="flex grow flex-col">
                    {/* Title: Event + Tile (Event only when there is none) */}
                    <h5
                      className={`text-sm ${notification.isRead ? "font-medium" : "font-bold"}`}
                    >
                      {notification.tileTitle
                        ? `${notification.eventTitle}: ${notification.tileTitle}`
                        : notification.eventTitle}
                    </h5>

                    {/* Message */}
                    <p
                      className={`text-sm ${notification.isRead ? "text-muted-foreground" : "text-foreground"} mb-2 mt-1`}
                    >
                      {notification.message}
                    </p>

                    {/* Timestamp */}
                    <p className="mb-2 text-xs text-muted-foreground">
                      {new Date(notification.createdAt).toLocaleString()}
                    </p>

                    {/* Action buttons */}
                    <div
                      className="mt-auto flex gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button asChild className="w-full flex-1" variant="ghost">
                        <Link
                          href={`/events/${notification.eventId}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleNotificationClick(notification.id).catch(
                              (e) => console.error(e)
                            )
                          }}
                        >
                          Event
                        </Link>
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
