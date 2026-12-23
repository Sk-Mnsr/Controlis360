<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

class EncheresAuction extends Model
{
    protected $fillable = [
        'auction_key',
        'published',
        'payload',
        'deleted_at',
    ];

    protected function casts(): array
    {
        return [
            'published' => 'boolean',
            'payload' => 'array',
            'deleted_at' => 'datetime',
        ];
    }

    public static function deletedAtReady(): bool
    {
        return Schema::hasColumn('encheres_auctions', 'deleted_at');
    }

    public static function ensureDeletedAtColumn(): void
    {
        if (static::deletedAtReady()) {
            return;
        }

        try {
            Schema::table('encheres_auctions', function (Blueprint $table) {
                $table->softDeletes();
            });
        } catch (\Throwable) {
            // Le catalogue reste lisible même si la colonne ne peut pas être ajoutée.
        }
    }

    public function scopeNotDeleted(Builder $query): Builder
    {
        if (static::deletedAtReady()) {
            $query->whereNull('deleted_at');
        }

        return $query;
    }

    public function isMarkedDeleted(): bool
    {
        return static::deletedAtReady() && $this->deleted_at !== null;
    }

    public function markDeleted(): void
    {
        if (static::deletedAtReady()) {
            $this->deleted_at = now();
            $this->save();

            return;
        }

        $this->delete();
    }
}
