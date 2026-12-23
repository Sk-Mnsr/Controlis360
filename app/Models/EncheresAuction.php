<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class EncheresAuction extends Model
{
    use SoftDeletes;

    protected $fillable = [
        'auction_key',
        'published',
        'payload',
    ];

    protected function casts(): array
    {
        return [
            'published' => 'boolean',
            'payload' => 'array',
        ];
    }
}
