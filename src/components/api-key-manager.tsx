"use client"

import { useState, useActionState, useEffect, useTransition } from "react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "@/hooks/use-toast"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import Link from "next/link"
import {
  Key,
  Plus,
  Trash2,
  Copy,
  ExternalLink,
  Link2,
  TriangleAlert,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { formatDistanceToNow } from "date-fns"
import {
  createApiKey,
  deleteApiKey,
  revokeApiKey,
} from "@/app/actions/api-keys"
import { useFormStatus } from "react-dom"

interface ApiKey {
  id: string
  name: string
  description: string | null
  createdAt: string
  lastUsed: string | null
  /** First characters of the key; keys from before the hashing migration may lack it until first use. */
  keyPrefix: string | null
  scopes: string[]
  expiresAt: string | null
  revokedAt: string | null
  status: "active" | "revoked" | "expired"
}

/** The RuneLite Plugin Hub page of the plugin. */
export const PLUGIN_HUB_URL =
  "https://runelite.net/plugin-hub/show/bingoscape-companion"

interface CreatedKey {
  key: string
  scopes: string[]
}

function CreateButton() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Creating..." : "Create Key"}
    </Button>
  )
}

/** The primary way to connect RuneLite: linking with a code. */
function LinkRuneLiteButton() {
  return (
    <Button asChild>
      <Link href="/profile/runelite">
        <Link2 className="mr-2 h-4 w-4" />
        Link RuneLite
      </Link>
    </Button>
  )
}

function CreatedKeyCard({
  created,
  onDone,
  onCopy,
}: {
  created: CreatedKey
  onDone: () => void
  onCopy: (text: string) => void
}) {
  const readOnly = !created.scopes.includes("submit")
  return (
    <Card className="border-success bg-success/5 mb-6">
      <CardHeader>
        <CardTitle className="text-success">
          Key created: connect RuneLite
        </CardTitle>
        <CardDescription>
          Copy the key now. It is shown only this once; if you lose it, create a
          new one.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center space-x-2">
          <Input
            value={created.key}
            readOnly
            className="bg-background font-mono"
            aria-label="New API key"
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button
            size="icon"
            onClick={() => onCopy(created.key)}
            aria-label="Copy API key"
          >
            <Copy className="h-4 w-4" />
          </Button>
        </div>
        {readOnly && (
          <p className="text-warning text-sm">
            This read-only key cannot submit screenshots or drops. Create a key
            without &quot;Read-only&quot; to use auto-submissions.
          </p>
        )}
        <ol className="text-muted-foreground list-decimal space-y-1 pl-5 text-sm">
          <li>
            Install the BingoScape plugin from the{" "}
            <a
              href={PLUGIN_HUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground inline-flex items-center gap-1 underline underline-offset-2"
            >
              RuneLite Plugin Hub
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            .
          </li>
          <li>
            Open RuneLite → Configuration → BingoScape → API Key and paste the
            key.
          </li>
          <li>
            Open the BingoScape side panel: it shows who you are connected as.
          </li>
        </ol>
      </CardContent>
      <CardFooter>
        <Button variant="outline" onClick={onDone}>
          I&apos;ve copied my key
        </Button>
      </CardFooter>
    </Card>
  )
}

export function ApiKeyManager({ initialKeys }: { initialKeys: ApiKey[] }) {
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false)
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<CreatedKey | null>(
    null
  )

  const [keyToDelete, setKeyToDelete] = useState<string | null>(null)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [isPendingDelete, startDeleteTransition] = useTransition()

  const [createState, createFormAction] = useActionState(createApiKey, null)

  useEffect(() => {
    if (createState?.success && createState.key) {
      const newKey: CreatedKey = {
        key: createState.key.key,
        scopes: createState.key.scopes,
      }
      setTimeout(() => {
        setNewlyCreatedKey(newKey)
        setIsCreateDialogOpen(false)
        toast({
          title: "Success",
          description: "API key created successfully",
        })
      }, 0)
    } else if (createState?.error) {
      toast({
        title: "Error",
        description: createState.error,
        variant: "destructive",
      })
    }
  }, [createState])

  const handleDeleteKey = () => {
    if (!keyToDelete) return
    startDeleteTransition(async () => {
      // An active key is revoked (it stops working at once and stays in the
      // list); an already revoked or expired one is removed for good.
      const target = initialKeys.find((k) => k.id === keyToDelete)
      const revoking = target?.status === "active"
      const result = revoking
        ? await revokeApiKey(keyToDelete)
        : await deleteApiKey(keyToDelete)
      if (result.success) {
        setIsDeleteDialogOpen(false)
        setKeyToDelete(null)
        toast({
          title: "Success",
          description: revoking
            ? "API key revoked"
            : "API key deleted successfully",
        })
      } else {
        toast({
          title: "Error",
          description: result.error || "Failed to delete API key",
          variant: "destructive",
        })
      }
    })
  }

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast({
        title: "Copied",
        description: "API key copied to clipboard",
      })
    } catch {
      toast({
        title: "Could not copy",
        description: "Select the key and copy it by hand (Ctrl+C).",
        variant: "destructive",
      })
    }
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">RuneLite</h1>
          <p className="text-muted-foreground mt-2">
            Advanced: API keys for the BingoScape RuneLite plugin and your own
            scripts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LinkRuneLiteButton />
          <Dialog
            open={isCreateDialogOpen}
            onOpenChange={setIsCreateDialogOpen}
          >
            <DialogTrigger asChild>
              <Button variant="outline">
                <Plus className="mr-2 h-4 w-4" />
                Create legacy key
              </Button>
            </DialogTrigger>
            <DialogContent>
              <form action={createFormAction}>
                <DialogHeader>
                  <DialogTitle>Create New API Key</DialogTitle>
                  <DialogDescription>
                    Legacy API keys still work, but linking RuneLite is safer:
                    its tokens expire and renew on their own. Keep your keys
                    secure.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-4">
                  <div className="grid gap-2">
                    <Label htmlFor="name">Key Name</Label>
                    <Input
                      id="name"
                      name="name"
                      placeholder="My RuneLite Plugin"
                      required
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="description">Description (Optional)</Label>
                    <Input
                      id="description"
                      name="description"
                      placeholder="Used for my personal RuneLite client"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="expiresInDays">Expires</Label>
                    <Select name="expiresInDays" defaultValue="never">
                      <SelectTrigger id="expiresInDays">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="never">Never</SelectItem>
                        <SelectItem value="30">In 30 days</SelectItem>
                        <SelectItem value="90">In 90 days</SelectItem>
                        <SelectItem value="365">In 1 year</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox id="readOnly" name="readOnly" />
                    <Label htmlFor="readOnly">
                      Read-only (cannot submit images or drops)
                    </Label>
                  </div>
                </div>
                <DialogFooter>
                  <CreateButton />
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Alert className="mb-6">
        <TriangleAlert className="h-4 w-4" />
        <AlertTitle>API keys are deprecated</AlertTitle>
        <AlertDescription>
          Link RuneLite with a code instead: no key to copy, tokens that renew
          on their own and one click to unlink. Existing keys keep working for
          now.
        </AlertDescription>
      </Alert>

      {newlyCreatedKey && (
        <CreatedKeyCard
          created={newlyCreatedKey}
          onCopy={(text) => void copyToClipboard(text)}
          onDone={() => setNewlyCreatedKey(null)}
        />
      )}

      <div className="grid gap-6">
        {initialKeys.length === 0 ? (
          <Card className="flex flex-col items-center justify-center py-12 text-center">
            <Key className="text-muted-foreground mb-4 h-12 w-12 opacity-50" />
            <CardTitle className="mb-2">Not connected yet</CardTitle>
            <CardDescription className="mb-6 max-w-sm">
              Link the BingoScape plugin in RuneLite to submit drops and see
              your boards in game.
            </CardDescription>
            <LinkRuneLiteButton />
          </Card>
        ) : (
          initialKeys.map((key) => (
            <Card key={key.id}>
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="flex items-center text-lg">
                      <Key className="text-muted-foreground mr-2 h-5 w-5" />
                      {key.name}
                      <Badge variant="secondary" className="ml-2">
                        Legacy
                      </Badge>
                      {key.status !== "active" && (
                        <Badge variant="outline" className="ml-2">
                          {key.status === "revoked" ? "Revoked" : "Expired"}
                        </Badge>
                      )}
                    </CardTitle>
                    {key.description && (
                      <CardDescription className="mt-1">
                        {key.description}
                      </CardDescription>
                    )}
                  </div>
                  <AlertDialog
                    open={isDeleteDialogOpen && keyToDelete === key.id}
                    onOpenChange={(open) => {
                      setIsDeleteDialogOpen(open)
                      if (!open) setKeyToDelete(null)
                    }}
                  >
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-danger hover:bg-destructive/10"
                        onClick={() => setKeyToDelete(key.id)}
                        aria-label={
                          key.status === "active"
                            ? "Revoke API key"
                            : "Delete API key"
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          {key.status === "active"
                            ? "Revoke API Key"
                            : "Delete API Key"}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {key.status === "active"
                            ? "Are you sure you want to revoke this API key? Any applications using it will stop working immediately. This cannot be undone."
                            : "Remove this key from the list? This cannot be undone."}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <Button
                          variant="destructive"
                          onClick={handleDeleteKey}
                          disabled={isPendingDelete}
                        >
                          {key.status === "active"
                            ? isPendingDelete
                              ? "Revoking..."
                              : "Revoke"
                            : isPendingDelete
                              ? "Deleting..."
                              : "Delete"}
                        </Button>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-muted-foreground space-y-1 text-sm">
                  <div className="flex items-center">
                    <span className="w-24 font-medium">Key:</span>
                    <span className="font-mono">
                      {key.keyPrefix ? `${key.keyPrefix}...` : "bsn_..."}
                    </span>
                    {!key.scopes.includes("submit") && (
                      <Badge variant="secondary" className="ml-2">
                        Read-only
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center">
                    <span className="w-24 font-medium">Created:</span>
                    <span>
                      {formatDistanceToNow(new Date(key.createdAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>
                  {key.expiresAt && (
                    <div className="flex items-center">
                      <span className="w-24 font-medium">
                        {key.status === "expired" ? "Expired:" : "Expires:"}
                      </span>
                      <span>
                        {formatDistanceToNow(new Date(key.expiresAt), {
                          addSuffix: true,
                        })}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center">
                    <span className="w-24 font-medium">Last used:</span>
                    <span>
                      {key.lastUsed
                        ? formatDistanceToNow(new Date(key.lastUsed), {
                            addSuffix: true,
                          })
                        : "Never"}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}
